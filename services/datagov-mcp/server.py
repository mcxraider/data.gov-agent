"""MCP server: disk-backed data.gov.sg SQL analysis, pandas, and charts."""

import io
import os
import threading
from datetime import UTC, datetime
import traceback
import uuid
import re
import tempfile
import json
from contextlib import contextmanager

import duckdb
import httpx
import pyarrow as pa
import pyarrow.parquet as pq
from contextlib import redirect_stdout

import matplotlib

matplotlib.use("Agg")  # no display in a container
import matplotlib.pyplot as plt
import pandas as pd
from fastmcp import FastMCP

import datagov
import geojson_data
import xlsx_data
from dataset_errors import DatasetError

CACHE = os.environ.get("PARQUET_DIR", "/data/cache/parquet")
CHARTS = os.environ.get("CHARTS_DIR", "/data/charts")

mcp = FastMCP("datagov")

# `redirect_stdout` and matplotlib's current figure are process-global, so two tool calls in the
# same process cannot both be inside _run: one call's prints land in the other's stdout, and one
# chart saves the other's figure. One live Hermes run does NOT mean one tool call at a time —
# parallel-safe MCP tools are invoked concurrently.
#
# Reentrant because make_chart holds it across close/execute/save/cleanup and run_pandas takes it
# again underneath.
#
# ponytail: one global lock, so concurrent analysis serializes rather than running in parallel.
# A per-call subprocess would restore parallelism (and give real resource isolation) if the wait
# ever matters; correctness first.
_EXEC_LOCK = threading.RLock()


def _validate(dataset_id):
    if not re.fullmatch(r"d_[0-9a-f]{32}", dataset_id):
        raise ValueError("Expected a data.gov.sg dataset ID: d_ followed by 32 hex digits")


@contextmanager
def _connection():
    os.makedirs(os.path.join(CACHE, "v2"), exist_ok=True)
    with tempfile.TemporaryDirectory(dir=os.path.join(CACHE, "v2"), prefix="spill-") as spill:
        con = duckdb.connect(config={"memory_limit": "1.5GiB", "threads": "2",
                                    "temp_directory": spill, "preserve_insertion_order": "false",
                                    "autoload_known_extensions": "false",
                                    "autoinstall_known_extensions": "false"})
        try:
            yield con
        finally:
            con.close()


def _cached(dataset_id, metadata=None):
    """Path to the dataset's parquet, ingesting it first if absent.

    Completeness IS guaranteed: ingestion writes into a temporary directory and publishes with
    one `os.replace`, so a failed or truncated download leaves no file to find — a cache hit is
    always a whole dataset. (The older truncated-cache bug wrote in place.)

    Freshness is NOT. An existing file is returned without asking data.gov.sg whether the source
    changed since, so a hit can be arbitrarily stale. `load_dataset` reports when this copy was
    ingested so an answer can be honest about it; deleting `data/cache/parquet` forces a reload.
    Revalidating against `lastUpdatedAt` would be the fix, at one metadata call per load.
    """
    _validate(dataset_id)
    for version in ('v2', 'geojson-v1', 'xlsx-v1'):
        path = os.path.join(CACHE, version, dataset_id + '.parquet')
        if os.path.exists(path):
            return path, True, 'cache'
    metadata = metadata if metadata is not None else datagov.dataset_metadata(dataset_id)
    fmt = metadata.get('format', '').upper()
    if fmt not in ('CSV', 'GEOJSON', 'XLSX'):
        raise DatasetError('UNSUPPORTED_FORMAT', 'Supported formats are CSV, GEOJSON, and single-sheet XLSX; API and PDF are unsupported')
    root = os.path.join(CACHE, {'GEOJSON': 'geojson-v1', 'XLSX': 'xlsx-v1', 'CSV': 'v2'}[fmt])
    os.makedirs(root, exist_ok=True)
    path = os.path.join(root, dataset_id + '.parquet')
    with tempfile.TemporaryDirectory(dir=root, prefix="ingest-") as work:
        csv = os.path.join(work, "download.csv")
        parquet = os.path.join(work, "dataset.parquet")
        source = "bulk"
        if fmt in ('GEOJSON', 'XLSX'):
            if not datagov.download_dataset(dataset_id, csv):
                raise DatasetError('DOWNLOAD_UNAVAILABLE', f'{fmt} bulk download unavailable; retry later')
            (geojson_data if fmt == 'GEOJSON' else xlsx_data).convert(csv, parquet)
        elif datagov.download_dataset(dataset_id, csv):
            with _connection() as con:
                relation = con.read_csv(csv, all_varchar=True)
                names = [c for c in relation.columns if c != "vault_id"]
                relation.project(", ".join('"' + c.replace('"', '""') + '"' for c in names)).write_parquet(parquet)
        else:
            source = "pagination"
            writer = None
            try:
                for rows in datagov.iter_rows(dataset_id):
                    if not rows:
                        continue
                    if writer is None:
                        names = [c for c in rows[0] if c != "vault_id"]
                        schema = pa.schema([(c, pa.string()) for c in names])
                        writer = pq.ParquetWriter(parquet, schema)
                    if any(set(r) - {"vault_id"} != set(names) for r in rows):
                        raise ValueError("Dataset columns changed during pagination; retry a fresh load")
                    table = pa.Table.from_pylist([
                        {c: None if r.get(c) is None else str(r[c]) for c in names}
                        for r in rows], schema=schema)
                    writer.write_table(table)
                if writer is None:
                    meta = datagov.dataset_metadata(dataset_id)
                    mapping = (meta.get("columnMetadata") or {}).get("metaMapping", {})
                    names = [c["name"] for c in mapping.values() if c.get("name") != "vault_id"]
                    if not names:
                        raise ValueError("Empty dataset has no column schema")
                    pq.write_table(pa.table({c: pa.array([], type=pa.string()) for c in names}), parquet)
            finally:
                if writer is not None:
                    writer.close()
        os.replace(parquet, path)
    return path, False, source


def _frame(dataset_id):
    """Legacy pandas materialization; full datasets remain memory-bound."""
    path, _, _ = _cached(dataset_id)
    df = pd.read_parquet(path)
    for col in df.columns:
        num = pd.to_numeric(df[col], errors="coerce")
        if num.notna().sum() >= df[col].notna().sum() * 0.9:
            df[col] = num
    return df


def _safe_message(message):
    message = re.sub(r"https?://[^\s\"\']+", "<redacted URL>", message)
    for key in ("DATAGOV_API_KEY", "CUSTOM_KEY", "TYPESAFE_API_KEY"):
        if value := os.environ.get(key):
            message = message.replace(value, "<redacted>")
    return message[:800]


def _error(exc, dataset_ids, stage):
    if isinstance(exc, (DatasetError, datagov.InvalidUpstreamResponse)):
        return {"status": "error", "dataset_ids": dataset_ids, "stage": stage,
                "error_code": exc.code if isinstance(exc, DatasetError) else "INVALID_UPSTREAM_RESPONSE",
                "retryable": isinstance(exc, datagov.InvalidUpstreamResponse), "message": _safe_message(str(exc))}
    status = exc.response.status_code if isinstance(exc, httpx.HTTPStatusError) else None
    retryable = isinstance(exc, (httpx.TransportError, TimeoutError)) or status == 429 or (status is not None and status >= 500)
    # Exception text may contain API keys, signed URLs or model-written code.
    message = f"Upstream HTTP {status}" if status else {
        ValueError: "Invalid dataset ID, query, or result size; check tool requirements.",
        OSError: "Cache read/write failed; check available disk space and permissions.",
    }.get(type(exc), "Operation failed; check dataset availability, SQL column names and casts, or service logs.")
    if isinstance(exc, (ValueError, duckdb.Error)):
        message = _safe_message(str(exc).split("\n")[0])
    return {"status": "error", "dataset_ids": dataset_ids, "stage": stage,
            "error_code": f"HTTP_{status}" if status else type(exc).__name__,
            "retryable": retryable, "message": message}


def _query(sql, dataset_ids, limit):
    if not dataset_ids:
        raise ValueError("Supply at least one dataset")
    with _connection() as con:
        mapping = {}
        paths = []
        for i, did in enumerate(dataset_ids):
            path, _, _ = _cached(did)
            paths.append(path)
            name = f"dataset_{i}"
            con.read_parquet(path).create_view(name)
            mapping[name] = did
        con.execute("SET allowed_paths = ?", [paths])
        con.execute("SET enable_external_access=false")
        statements = con.extract_statements(sql)
        if len(statements) != 1 or statements[0].type != duckdb.StatementType.SELECT:
            raise ValueError("Supply one read-only SELECT or WITH statement")
        cursor = con.execute(sql)
        columns = [c[0] for c in cursor.description]
        rows = cursor.fetchmany(limit + 1)
        return columns, rows[:limit], len(rows) > limit, mapping


def _fmt(value):
    """Render `result` for the model. str() over repr(): repr of a numpy scalar
    is `np.float64(2.0)`, which reads as noise in an answer."""
    if value is None:
        return ""
    if isinstance(value, (pd.DataFrame, pd.Series)):
        return value.to_string(max_rows=100)[:4000]
    return str(value)[:4000]


def _run(code, dataset_ids, sql=None):
    """exec model-written pandas with the datasets bound, one call at a time. See _EXEC_LOCK."""
    with _EXEC_LOCK:
        return _run_unlocked(code, dataset_ids, sql)


def _run_unlocked(code, dataset_ids, sql=None):
    """exec model-written pandas with the datasets bound. Returns (out, result, err).

    ponytail: in-process exec; the container is the sandbox. It holds no model
    credentials and runs non-root with capabilities dropped and memory/pid
    limits, but egress is ordinary Docker networking — not restricted to
    data.gov.sg. Per-call subprocess with rlimits if this ever faces untrusted
    input.
    """
    env = {"pd": pd, "plt": plt}
    if sql is not None:
        columns, rows, truncated, _ = _query(sql, dataset_ids, 10_000)
        if truncated:
            raise ValueError("SQL result exceeds 10,000 rows; aggregate further before pandas")
        env["df"] = pd.DataFrame(rows, columns=columns)
    else:
        frames = {did: _frame(did) for did in dataset_ids}
        env["dfs"] = frames
        if len(dataset_ids) == 1:
            env["df"] = frames[dataset_ids[0]]

    buf = io.StringIO()
    try:
        with redirect_stdout(buf):
            exec(code, env)
        return buf.getvalue(), _fmt(env.get("result")), None
    except Exception:
        # Hand the traceback back as data so the model can self-correct.
        return buf.getvalue(), None, traceback.format_exc(limit=3)


def _schema(dataset_id):
    _validate(dataset_id)
    meta = datagov.dataset_metadata(dataset_id)
    cm = meta.get("columnMetadata") or {}
    # columnMetadata is keyed by opaque column ids: `order` gives the display
    # order, `metaMapping` holds the name/type per id (`map` is only id->name).
    meta_mapping = cm.get("metaMapping") or {}
    result = {
        "status": "ok", "format": meta.get("format"),
        "datasetId": dataset_id,
        "name": meta.get("name"),
        "description": (meta.get("description") or "")[:2000],
        # Coverage lets the agent reject a dataset on date range *before* paying
        # for a full download, and is the only way it can honour "say when data
        # is out of coverage".
        "coverageStart": meta.get("coverageStart"),
        "coverageEnd": meta.get("coverageEnd"),
        "datasetSize": meta.get("datasetSize"),
        "lastUpdatedAt": meta.get("lastUpdatedAt"),
        "columns": [
            {
                "name": c.get("name"),
                "title": c.get("columnTitle"),
                "type": c.get("dataType"),
                "categorical": c.get("isCategorical"),
            }
            for cid in cm.get("order", list(meta_mapping))
            if (c := meta_mapping.get(cid))
        ],
    }
    fmt = (meta.get('format') or '').upper()
    if fmt == 'CSV':
        result['sampleRows'] = datagov.get_rows(dataset_id, limit=5)
    elif fmt == 'XLSX':
        path, cached, source = _cached(dataset_id, meta)
        parquet = pq.ParquetFile(path)
        batches = parquet.iter_batches(batch_size=5)
        result.update(columns=[{'name': name, 'title': None, 'type': 'string',
                                'storedType': 'string', 'categorical': None}
                               for name in parquet.schema_arrow.names],
                      rows=parquet.metadata.num_rows, cached=cached, source=source,
                      sheet=parquet.schema_arrow.metadata[b'sheet'].decode(),
                      sampleRows=next(batches).to_pylist() if parquet.metadata.num_rows else [])
    elif fmt == 'GEOJSON':
        path, cached, source = _cached(dataset_id, meta)
        parquet = pq.ParquetFile(path)
        declared = {p['attribute']: p for p in (meta.get('geoJsonMetadata') or {}).get('properties', [])}
        result['columns'] = [{"name": name, "title": declared.get(name, {}).get('description'),
                              "type": declared.get(name, {}).get('dataType'), "storedType": "string",
                              "categorical": None} for name in parquet.schema_arrow.names]
        sample_names = [n for n in parquet.schema_arrow.names if n != '__geojson_geometry']
        batches = parquet.iter_batches(batch_size=5, columns=sample_names)
        result.update(rows=parquet.metadata.num_rows, cached=cached, source=source,
                      sampleRows=next(batches).to_pylist() if parquet.metadata.num_rows else [],
                      sampleRowsNote='Geometry coordinates omitted from samples; query __geojson_geometry with SQL.',
                      geometry={"column": "__geojson_geometry", "typeColumn": "__geojson_geometry_type",
                                "idColumn": "__geojson_id", "encoding": "GeoJSON text", "spatialOperations": False})
    else:
        raise DatasetError('UNSUPPORTED_FORMAT', 'Supported formats are CSV, GEOJSON, and single-sheet XLSX; API and PDF are unsupported')
    return result


@mcp.tool
def get_dataset_schema(dataset_id: str) -> dict:
    """Columns, coverage, format and up to 5 samples. XLSX (one sheet only) and GeoJSON inspection cache the full source; GeoJSON samples omit geometry coordinates. Check status."""
    try:
        return _schema(dataset_id)
    except Exception as exc:
        return _error(exc, [dataset_id], "schema")


@mcp.tool
def load_dataset(dataset_id: str) -> dict:
    """Cache complete CSV rows, single-sheet XLSX tables, or GeoJSON features on disk. Properties stay strings; geometry is JSON text. Check status before analysis."""
    try:
        path, cached, source = _cached(dataset_id)
        meta = pq.ParquetFile(path)
        return {"status": "ok", "datasetId": dataset_id,
                "rows": meta.metadata.num_rows, "columns": meta.schema_arrow.names,
                "dtypes": {c.name: str(c.type) for c in meta.schema_arrow},
                "cached": cached, "source": source,
                # When this copy was ingested. Nothing revalidates it against data.gov.sg, so an
                # old date is the only signal that an answer may be out of date.
                "cachedAt": datetime.fromtimestamp(os.path.getmtime(path), UTC).isoformat(timespec="seconds"),
                "format": (meta.schema_arrow.metadata or {}).get(b"format", b"CSV").decode(),
                **({"sheet": meta.schema_arrow.metadata[b"sheet"].decode()}
                   if b"sheet" in (meta.schema_arrow.metadata or {}) else {})}
    except Exception as exc:
        return _error(exc, [dataset_id], "load")


@mcp.tool
def run_sql(sql: str, dataset_ids: list[str]) -> dict:
    """Query complete disk-backed datasets as dataset_0, dataset_1, etc. One SELECT/WITH;
    explicitly cast string values with TRY_CAST. Returns at most 100 rows, with truncation flagged.
    """
    try:
        columns, rows, truncated, mapping = _query(sql, dataset_ids, 100)
        # Normalize timestamps/decimals for MCP JSON without exposing local file paths.
        return {"status": "ok", "columns": columns,
                "rows": json.loads(json.dumps(rows, default=str)),
                "truncated": truncated, "datasets": mapping, "sql": sql}
    except Exception as exc:
        return _error(exc, dataset_ids, "sql")


@mcp.tool
def run_pandas(code: str, dataset_ids: list[str], sql: str | None = None) -> dict:
    """Run pandas code. Prefer sql to bind a query result (at most 10,000 rows) as df.
    Without sql, legacy df/dfs loads whole datasets into memory. Assign result or print.
    """
    try:
        out, result, err = _run(code, dataset_ids, sql)
        return {"status": "error" if err else "ok", "stdout": out, "result": result,
                "error": _safe_message(err.strip().split("\n")[-1]) if err else None,
                "code": code, "sql": sql,
                **({"dataset_ids": dataset_ids, "stage": "pandas", "error_code": "PythonError",
                    "retryable": False, "message": "Correct the Python code or input types."} if err else {})}
    except Exception as exc:
        return _error(exc, dataset_ids, "pandas")


@mcp.tool
def make_chart(code: str, dataset_ids: list[str], sql: str | None = None) -> dict:
    """Chart a bounded SQL result as df; optional legacy whole-dataset pandas mode.
    Returns the chart filename. Prefer SQL aggregation before charting.
    """
    try:
        os.makedirs(CHARTS, exist_ok=True)
        # The whole sequence is one critical section: a concurrent call's plt.close("all") between
        # this exec and the savefig would discard this chart's figure (or save it to both files).
        with _EXEC_LOCK:
            try:
                plt.close("all")
                result = run_pandas(code, dataset_ids, sql)
                path = None
                if result["status"] == "ok" and plt.get_fignums():
                    path = os.path.join(CHARTS, f"{uuid.uuid4().hex[:12]}.png")
                    plt.savefig(path, dpi=120, bbox_inches="tight")
                return {**result, "chart": path}
            finally:
                plt.close("all")
    except Exception as exc:
        return {**_error(exc, dataset_ids, "chart"), "chart": None}



if __name__ == "__main__":
    mcp.run(transport="http", host="0.0.0.0", port=8000)
