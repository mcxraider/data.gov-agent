"""Tests for the datagov MCP server.

The live tests are the point: the broken links.next cursor is exactly the class
of bug a fixture hides. Skip them offline with -m "not live".
"""

import os

import httpx
import pandas as pd
import pytest

import datagov
from server import _run, get_dataset_schema, load_dataset

HDB = "d_8b84c4ee58e3cfc0ece0d773c8ca6abc"  # resale flat prices, ~200k rows

live = pytest.mark.live


# --- offline: the exec harness ---------------------------------------------


def test_run_binds_df_and_captures_stdout(tmp_path, monkeypatch):
    monkeypatch.setattr("server._frame", lambda d: pd.DataFrame({"a": [1, 2, 3]}))
    out, result, err = _run("print(df.a.sum())\nresult = df.a.mean()", ["d_x"])
    assert err is None
    assert out.strip() == "6"
    assert result == "2.0", "numpy scalars must render clean, not as np.float64(2.0)"


def test_run_returns_traceback_as_data(monkeypatch):
    monkeypatch.setattr("server._frame", lambda d: pd.DataFrame({"a": [1]}))
    out, result, err = _run("df.nonexistent_method()", ["d_x"])
    assert result is None
    assert err and "AttributeError" in err  # model self-corrects from this


def test_run_binds_dfs_for_multiple(monkeypatch):
    monkeypatch.setattr("server._frame", lambda d: pd.DataFrame({"a": [1]}))
    out, _, err = _run("print(sorted(dfs))", ["d_a", "d_b"])
    assert err is None and "d_a" in out and "d_b" in out


# --- offline: concurrent tool calls ---------------------------------------
#
# One live Hermes run does not mean one tool call at a time: redirect_stdout and matplotlib's
# current figure are process-global, so these are the tests that stop two answers mixing.


def test_concurrent_pandas_outputs_do_not_mix(monkeypatch):
    """Two run_pandas calls in flight at once must each get their own stdout."""
    import threading
    monkeypatch.setattr("server._frame", lambda d: pd.DataFrame({"a": [1]}))
    results = {}

    def call(tag):
        # The sleep inside the exec widens the window redirect_stdout is active.
        out, _, err = _run(f"import time\nprint('{tag}')\ntime.sleep(0.05)\nprint('{tag}')", ["d_x"])
        results[tag] = (out, err)

    threads = [threading.Thread(target=call, args=(t,)) for t in ("alpha", "beta")]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    for tag, (out, err) in results.items():
        assert err is None, err
        assert out.split() == [tag, tag], f"{tag} saw another call's stdout: {out!r}"


def test_concurrent_charts_each_save_their_own_figure(monkeypatch, tmp_path):
    """A second make_chart must not destroy the figure the first one is about to save.

    Handshaked, not timed: the quick call is forced to run its whole close/plot/save/cleanup
    sequence while the slow call sits between plotting and savefig. Without the critical section
    the slow call gets `chart: None` — its figure was closed underneath it — so a timing-based
    version of this test passes by luck. Events hang off `pd` because exec() gives the model's
    code its own globals: only the names _run binds (pd, plt, df) are reachable inside.
    """
    import threading
    from server import make_chart
    monkeypatch.setattr("server.CHARTS", str(tmp_path / "charts"))
    monkeypatch.setattr("server._frame", lambda d: pd.DataFrame({"a": [1, 2, 3]}))
    plotted, quick_done = threading.Event(), threading.Event()
    monkeypatch.setattr(pd, "_test_plotted", plotted, raising=False)
    monkeypatch.setattr(pd, "_test_quick_done", quick_done, raising=False)
    charts = {}

    def slow():
        # Different figure sizes, so a shared figure would show up as two identical files.
        charts["slow"] = make_chart(
            "fig = plt.figure(figsize=(8, 8))\nplt.plot(df.a)\n"
            "pd._test_plotted.set()\npd._test_quick_done.wait(3)",
            ["d_x"])

    def quick():
        plotted.wait(3)
        charts["quick"] = make_chart("fig = plt.figure(figsize=(2, 2))\nplt.plot(df.a * 2)", ["d_x"])
        quick_done.set()

    threads = [threading.Thread(target=f) for f in (slow, quick)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=10)
    assert not any(t.is_alive() for t in threads), "the exec critical section deadlocked"
    paths = []
    for tag, result in charts.items():
        assert result["status"] == "ok", result
        assert result["chart"], f"{tag} produced no chart: a concurrent plt.close ate its figure"
        paths.append(result["chart"])
    assert len(set(paths)) == 2, "two calls must not share one file"
    sizes = [os.path.getsize(p) for p in paths]
    assert all(s > 0 for s in sizes)
    assert sizes[0] != sizes[1], "both charts are the same image: one call saved the other's figure"


# --- live: API contract ----------------------------------------------------


@live
def test_live_offset_paging_is_not_broken():
    """Regression: the API's links.next ignores idCursor and re-serves page 1,
    so we page by offset. If offsets ever overlap, every analysis is wrong."""
    a = datagov.get_rows(HDB, limit=5, offset=0)
    b = datagov.get_rows(HDB, limit=5, offset=5)
    assert len(a) == len(b) == 5
    assert {r["vault_id"] for r in a}.isdisjoint({r["vault_id"] for r in b})


@live
def test_live_next_cursor_is_still_broken():
    """Documents why we ignore links.next. If this starts failing, the API got
    fixed and fetch_rows could follow the cursor instead."""
    d = datagov.get("/datasets/%s/list-rows" % HDB, limit=5)["data"]
    assert d["links"]["next"] == "idCursor%5Bvalue%5D=5&limit=5"
    again = datagov.get("/datasets/%s/list-rows" % HDB, limit=5, **{"idCursor[value]": 5})
    assert [r["vault_id"] for r in again["data"]["rows"]] == [r["vault_id"] for r in d["rows"]]


@live
def test_live_fetch_rows_pages_past_one_page():
    """Guards the cap removal. Uniqueness is the real check: if offsets ever
    start overlapping, every aggregate silently double-counts."""
    rows = datagov.fetch_rows(HDB)
    assert len(rows) > datagov.PAGE
    assert len({r["vault_id"] for r in rows}) == len(rows)


@live
def test_live_page_size_ceiling():
    assert len(datagov.get_rows(HDB, limit=datagov.PAGE, offset=0)) == datagov.PAGE
    with pytest.raises(httpx.HTTPStatusError) as e:
        datagov.get_rows(HDB, limit=20_000, offset=0)
    assert e.value.response.status_code == 413


@live
def test_live_list_endpoint_carries_name_and_description():
    """If this breaks, the indexer needs a per-dataset metadata call again."""
    ds = datagov.list_datasets(page=1)["data"]["datasets"]
    assert ds and all("name" in d and "description" in d for d in ds)


@live
def test_live_default_python_user_agent_is_blocked():
    """The API 403s urllib's default UA specifically (not empty UAs), which is
    why datagov.HEADERS sets one. Using stdlib urllib here would break."""
    blocked = httpx.get(
        f"{datagov.BASE}/datasets", params={"page": 1}, headers={"User-Agent": "Python-urllib/3.14"}
    )
    assert blocked.status_code == 403
    ours = httpx.get(f"{datagov.BASE}/datasets", params={"page": 1}, headers=datagov.HEADERS)
    assert ours.status_code == 200


@live
def test_live_schema_tool_resolves_column_types():
    s = get_dataset_schema(HDB)
    names = [c["name"] for c in s["columns"]]
    assert names[:3] == ["month", "town", "flat_type"]  # `order` is respected
    assert all(c["type"] for c in s["columns"])
    assert len(s["sampleRows"]) == 5


@live
def test_live_schema_tool_exposes_coverage():
    """Without these the agent cannot reject a dataset on date range, and its
    "say when data is out of coverage" rule becomes unfollowable."""
    s = get_dataset_schema(HDB)
    assert s["coverageStart"].startswith("2017")  # this dataset is the 2017+ era split
    assert s["coverageEnd"] and s["lastUpdatedAt"]
    assert isinstance(s["datasetSize"], int)


@live
def test_live_load_coerces_numerics(tmp_path, monkeypatch):
    monkeypatch.setattr("server.CACHE", str(tmp_path))
    info = load_dataset(HDB)
    # No row cap: a capped subset would make every aggregate over this wrong.
    assert info["rows"] > 200_000
    assert "truncated" not in info and "note" not in info
    assert "vault_id" not in info["columns"]
    assert info["dtypes"]["resale_price"] == "string"
    # town stays textual — pandas 2 calls this "object", pandas 3 "str".
    assert info["dtypes"]["town"] == "string"


@live
def test_live_gateway_has_configured_model():
    url, key, model = (os.environ.get(k) for k in ("CUSTOM_URL", "CUSTOM_KEY", "CUSTOM_MODEL"))
    if not (url and key and model):
        pytest.skip("gateway env not set")
    r = httpx.get(f"{url}/models", headers={"Authorization": f"Bearer {key}"}, timeout=30)
    r.raise_for_status()
    assert model in {m["id"] for m in r.json()["data"]}

# --- disk-backed ingestion and analysis -----------------------------------

BLOCKS = "d_17f5382f26140b1fdae0ba2ef6239d2f"


@pytest.fixture
def disk_cache(tmp_path, monkeypatch):
    monkeypatch.setattr("server.CACHE", str(tmp_path))
    return tmp_path


def test_bulk_cache_preserves_values_and_reuses(disk_cache, monkeypatch):
    def download(did, path):
        with open(path, "w") as f:
            f.write('id,label,value\n001,"hello, world",2\n002,other,\n')
        return True
    monkeypatch.setattr(datagov, "download_dataset", download)
    first = load_dataset(HDB)
    assert first["status"] == "ok" and first["rows"] == 2
    assert first["source"] == "bulk" and not first["cached"]
    monkeypatch.setattr(datagov, "download_dataset", lambda *a: pytest.fail("cache missed"))
    assert load_dataset(HDB)["cached"]
    from server import run_sql
    result = run_sql('SELECT * FROM dataset_0 ORDER BY id', [HDB])
    assert result["rows"] == [["001", "hello, world", "2"], ["002", "other", None]]


def test_adaptive_pages_retry_same_offset(monkeypatch):
    calls = []
    monkeypatch.setattr(datagov, "PAGE", 4)
    def rows(did, limit, offset):
        calls.append((limit, offset))
        if limit > 2:
            raise httpx.HTTPStatusError("large", request=httpx.Request("GET", "https://example.org"),
                                       response=httpx.Response(413))
        return [{"id": str(i)} for i in range(offset, min(offset + limit, 5))]
    monkeypatch.setattr(datagov, "get_rows", rows)
    assert len(datagov.fetch_rows(HDB)) == 5
    assert calls == [(4, 0), (2, 0), (2, 2), (2, 4)]


def test_paginated_cache_types_and_failure_cleanup(disk_cache, monkeypatch):
    monkeypatch.setattr(datagov, "download_dataset", lambda *a: False)
    monkeypatch.setattr(datagov, "iter_rows", lambda d: iter([[{"id": "001", "v": None}], [{"id": "002", "v": "2"}]]))
    assert load_dataset(HDB)["source"] == "pagination"
    from server import run_sql
    assert run_sql('SELECT id, v FROM dataset_0 ORDER BY id', [HDB])["rows"] == [["001", None], ["002", "2"]]
    def broken(did):
        yield [{"id": "001"}]
        raise OSError("secret URL")
    monkeypatch.setattr(datagov, "iter_rows", broken)
    failure = load_dataset(BLOCKS)
    assert failure["status"] == "error" and "secret" not in str(failure)
    assert not (disk_cache / "v2" / (BLOCKS + ".parquet")).exists()
    assert not list((disk_cache / "v2").glob("ingest-*"))


def test_empty_cache_retains_schema(disk_cache, monkeypatch):
    monkeypatch.setattr(datagov, "download_dataset", lambda *a: False)
    monkeypatch.setattr(datagov, "iter_rows", lambda d: iter([[]]))
    monkeypatch.setattr(datagov, "dataset_metadata", lambda d: {"format": "CSV", "columnMetadata": {"metaMapping": {"x": {"name": "id"}}}})
    info = load_dataset(HDB)
    assert info["rows"] == 0 and info["columns"] == ["id"]


def test_sql_limits_security_and_pandas(disk_cache, monkeypatch):
    monkeypatch.setattr(datagov, "download_dataset", lambda *a: False)
    monkeypatch.setattr(datagov, "iter_rows", lambda d: iter([[{"id": str(i)} for i in range(10001)]]))
    from server import run_sql, run_pandas
    result = run_sql("SELECT * FROM dataset_0", [HDB])
    assert len(result["rows"]) == 100 and result["truncated"]
    assert run_sql("SELECT count(*) FROM dataset_0", [HDB])["rows"] == [[10001]]
    for sql in ["DROP VIEW dataset_0", "SELECT 1; SELECT 2", "COPY dataset_0 TO '/tmp/leak'", "SELECT * FROM read_csv('/etc/passwd')", "SELECT * FROM read_csv('https://example.org/data.csv')", "INSTALL httpfs", "SET enable_external_access=true"]:
        assert run_sql(sql, [HDB])["status"] == "error", sql
    assert run_sql("SELECT 1", ["../../etc/passwd"])["status"] == "error"
    assert run_pandas("result = len(df)", [HDB], sql="SELECT * FROM dataset_0")["status"] == "error"
    info = run_pandas("result = int(df.n.iloc[0])", [HDB], sql="SELECT count(*) AS n FROM dataset_0")
    assert info["result"] == "10001"


def test_direct_poll_fallback_and_no_key_to_signed_url(tmp_path, monkeypatch):
    calls = []
    def request(url, **kwargs):
        calls.append((url, kwargs))
        if url.endswith("initiate-download"):
            raise httpx.HTTPStatusError("missing", request=httpx.Request("GET", url), response=httpx.Response(404))
        if url.endswith("poll-download"):
            return {"data": {"url": "https://example.org/signed"}}
    monkeypatch.setattr(datagov, "request", request)
    assert datagov.download_dataset(HDB, str(tmp_path / "download"))
    assert len(calls) == 3 and not calls[-1][1].get("authenticated", False)


def test_request_retries_bounded_and_retry_after(monkeypatch):
    sleeps = []
    calls = []
    def handler(request):
        calls.append(request)
        return httpx.Response(429, headers={"Retry-After": "3"})
    monkeypatch.setattr(datagov, "_client", httpx.Client(transport=httpx.MockTransport(handler)))
    monkeypatch.setattr(datagov.time, "sleep", sleeps.append)
    with pytest.raises(httpx.HTTPStatusError):
        datagov.request("https://example.org")
    assert len(calls) == 5 and sleeps == [3, 3, 3, 3]


@live
def test_live_blocks_cache_matches_adaptive_pages(disk_cache):
    from server import run_sql
    info = load_dataset(BLOCKS)
    assert info["status"] == "ok" and info["source"] in ("bulk", "pagination")
    rows = datagov.fetch_rows(BLOCKS)
    assert info["rows"] == len(rows)
    expected = sum(str(r.get("residential")) == "Y" and str(r.get("year_completed", "")).isdigit()
                   and int(r["year_completed"]) < 1980 for r in rows)
    result = run_sql("SELECT count(*) FROM dataset_0 WHERE residential = 'Y' AND TRY_CAST(year_completed AS INTEGER) < 1980", [BLOCKS])
    assert result["rows"] == [[expected]]


@pytest.mark.skipif(os.environ.get("RUN_SPILL_TEST") != "1", reason="opt-in disk spill exercise")
def test_large_query_spills_under_memory_limit(disk_cache):
    import json
    from server import _connection
    root = disk_cache / "v2"
    root.mkdir(exist_ok=True)
    source = root / "large.parquet"
    profile = root / "profile.json"
    with _connection() as con:
        # 1.79 GB of uncompressed strings, above the 1.5 GiB execution budget.
        con.execute("COPY (SELECT i, repeat(md5(i::VARCHAR), 4) AS payload FROM range(14000000) t(i)) TO ? (FORMAT PARQUET)", [str(source)])
    with _connection() as con:
        con.execute("PRAGMA enable_profiling='json'")
        con.execute("SET profiling_output = ?", [str(profile)])
        con.read_parquet(str(source)).create_view("large_source")
        result = con.execute("SELECT count(*), sum(length(payload)) FROM (SELECT payload, count(*) FROM large_source GROUP BY payload)").fetchall()[0]
        assert result == (14000000, 14000000 * 128)
    info = json.loads(profile.read_text())
    assert info["system_peak_temp_dir_size"] > 0
    # DuckDB profiling counts internal allocations, not container resident memory.
    from pathlib import Path
    cgroup = Path("/sys/fs/cgroup")
    if (cgroup / "memory.max").exists():
        maximum = (cgroup / "memory.max").read_text().strip()
        if maximum != "max":
            assert int((cgroup / "memory.peak").read_text()) <= int(maximum) <= 2 * 1024**3
            events = dict(line.split() for line in (cgroup / "memory.events").read_text().splitlines())
            assert int(events["oom_kill"]) == 0


def test_stream_preserves_signed_query(tmp_path, monkeypatch):
    def handler(request):
        assert request.url.params["signature"] == "abc"
        assert "apiKey" not in request.url.params
        return httpx.Response(200, content=b"id\n001\n")
    monkeypatch.setattr(datagov, "_client", httpx.Client(transport=httpx.MockTransport(handler)))
    target = tmp_path / "file.csv"
    datagov.request("https://example.org/file?signature=abc", destination=target)
    assert target.read_bytes() == b"id\n001\n"


@pytest.mark.parametrize('kind', ['network', 'server'])
def test_transient_request_recovers(monkeypatch, kind):
    calls = []
    def handler(request):
        calls.append(request)
        if len(calls) == 1:
            if kind == 'network':
                raise httpx.ConnectError('offline', request=request)
            return httpx.Response(503)
        return httpx.Response(200, json={'ok': True})
    monkeypatch.setattr(datagov, '_client', httpx.Client(transport=httpx.MockTransport(handler)))
    monkeypatch.setattr(datagov.time, 'sleep', lambda n: None)
    assert datagov.request('https://example.org') == {'ok': True}
    assert len(calls) == 2


def test_poll_deadline_is_bounded(tmp_path, monkeypatch):
    elapsed = [0]
    monkeypatch.setattr(datagov.time, 'monotonic', lambda: elapsed[0])
    monkeypatch.setattr(datagov.time, 'sleep', lambda n: elapsed.__setitem__(0, elapsed[0] + n))
    monkeypatch.setattr(datagov, 'request', lambda *a, **k: {'data': {'status': 'PENDING'}})
    assert not datagov.download_dataset(HDB, tmp_path / 'unused')
    assert elapsed[0] == 120


def test_chart_uses_sql_result(disk_cache, tmp_path, monkeypatch):
    from server import make_chart
    monkeypatch.setattr('server.CHARTS', str(tmp_path / 'charts'))
    monkeypatch.setattr(datagov, 'download_dataset', lambda *a: False)
    monkeypatch.setattr(datagov, 'iter_rows', lambda d: iter([[{'x': '1'}, {'x': '2'}]]))
    result = make_chart('df.plot.bar(x="x", y="n")', [HDB], sql='SELECT x, count(*) AS n FROM dataset_0 GROUP BY x')
    assert result['status'] == 'ok' and os.path.exists(result['chart'])


def test_failed_stream_restarts_file(tmp_path, monkeypatch):
    class Broken(httpx.SyncByteStream):
        def __iter__(self):
            yield b'partial'
            raise httpx.ReadError('connection lost')
    attempts = []
    def handler(request):
        attempts.append(request)
        return httpx.Response(200, stream=Broken()) if len(attempts) == 1 else httpx.Response(200, content=b'complete')
    monkeypatch.setattr(datagov, '_client', httpx.Client(transport=httpx.MockTransport(handler)))
    monkeypatch.setattr(datagov.time, 'sleep', lambda n: None)
    target = tmp_path / 'download.csv'
    datagov.request('https://example.org/file', destination=target)
    assert len(attempts) == 2 and target.read_bytes() == b'complete'


@pytest.fixture(autouse=True)
def offline_metadata(request, monkeypatch):
    if not request.node.get_closest_marker('live'):
        monkeypatch.setattr(datagov, 'dataset_metadata', lambda d: {'format': 'CSV'})


GEO = 'd_16b157c52ed637edd6ba1232e026258d'


def geo_source(monkeypatch, document):
    import json
    monkeypatch.setattr(datagov, 'dataset_metadata', lambda d: {'format': 'GEOJSON', 'name': 'features'})
    def download(did, path):
        with open(path, 'w') as f:
            f.write(document if isinstance(document, str) else json.dumps(document))
        return True
    monkeypatch.setattr(datagov, 'download_dataset', download)
    monkeypatch.setattr(datagov, 'get_rows', lambda *a, **k: pytest.fail('GeoJSON requested tabular rows'))


def feature(properties=None, geometry=None, **extra):
    return dict(type='Feature', properties=properties, geometry=geometry, **extra)


def collection(features):
    return dict(type='FeatureCollection', features=features)


def test_geojson_roundtrip(disk_cache, monkeypatch):
    import json
    from server import run_sql
    geometries = [
        {'type': 'Point', 'coordinates': [103.1, 1.2]},
        {'type': 'Polygon', 'coordinates': [[[0, 0], [1, 0], [1, 1], [0, 0]]]},
        {'type': 'MultiPolygon', 'coordinates': []},
        {'type': 'GeometryCollection', 'geometries': [{'type': 'Point', 'coordinates': [1, 2]}]},
        None,
    ]
    features = [feature({'code': '001', 'n': 2, 'nested': {'x': [1, True]}}, g, id=i)
                for i, g in enumerate(geometries)]
    features[-1]['properties'] = {'late': 'yes', 'code': None}
    geo_source(monkeypatch, collection(features))
    schema = get_dataset_schema(GEO)
    assert schema['status'] == 'ok' and schema['format'] == 'GEOJSON'
    assert schema['rows'] == 5 and schema['source'] == 'bulk'
    assert 'late' in [c['name'] for c in schema['columns']]
    assert '__geojson_geometry' not in schema['sampleRows'][0]
    assert schema['sampleRows'][0]['code'] == '001'
    assert load_dataset(GEO)['cached']
    monkeypatch.setattr(datagov, 'download_dataset', lambda *a: pytest.fail('cache missed'))
    r = run_sql('SELECT code, n, nested, __geojson_geometry, __geojson_id FROM dataset_0', [GEO])
    assert r['status'] == 'ok' and len(r['rows']) == 5
    assert r['rows'][0][:2] == ['001', '2']
    assert json.loads(r['rows'][0][2]) == {'x': [1, True]}
    assert json.loads(r['rows'][0][3]) == geometries[0]
    assert r['rows'][0][4] == '0' and r['rows'][-1][0] is None
    assert run_sql('SELECT count(*) FROM dataset_0', [GEO])['rows'] == [[5]]
    assert run_sql("SELECT * FROM read_csv('/etc/passwd')", [GEO])['status'] == 'error'


@pytest.mark.parametrize('features', [[], [feature()], [feature({'x': 'a'}), feature({'x': 'a'})]])
def test_geojson_empty_null_duplicates(disk_cache, monkeypatch, features):
    geo_source(monkeypatch, collection(features))
    assert load_dataset(GEO)['rows'] == len(features)


@pytest.mark.parametrize('document', [
    {'type': 'Point', 'coordinates': [1, 2]},
    {'type': 'FeatureCollection', 'features': {}},
    collection([feature({'__geojson_geometry': 'bad'})]),
    collection([feature({'A': 1}), feature({'a': 2})]),
    collection([feature([], None)]),
    collection([feature({}, {'type': 'Point', 'coordinates': ['a', 2]})]),
    collection([feature({}, {'type': 'GeometryCollection', 'geometries': [None]})]),
    collection([{'type': 'Feature', 'properties': {}}]),
    '{"type":"FeatureCollection","features":[{"type":"Feature","properties":{},"geometry":null}',
])
def test_geojson_invalid_atomic(disk_cache, monkeypatch, document):
    geo_source(monkeypatch, document)
    result = load_dataset(GEO)
    assert result['error_code'] == 'INVALID_GEOJSON' and not result['retryable']
    assert not list(disk_cache.glob('geojson-v1/*.parquet'))
    assert not list(disk_cache.glob('geojson-v1/ingest-*'))


def test_geojson_bulk_required(disk_cache, monkeypatch):
    geo_source(monkeypatch, collection([]))
    monkeypatch.setattr(datagov, 'download_dataset', lambda *a: False)
    assert load_dataset(GEO)['error_code'] == 'DOWNLOAD_UNAVAILABLE'


@pytest.mark.parametrize('content', [b'', b'not json'])
def test_invalid_api_json(monkeypatch, content):
    monkeypatch.setattr(datagov, '_client', httpx.Client(transport=httpx.MockTransport(
        lambda r: httpx.Response(200, content=content))))
    monkeypatch.setattr(datagov, 'dataset_metadata', lambda d: datagov.get('/metadata'))
    result = get_dataset_schema(GEO)
    assert result['error_code'] == 'INVALID_UPSTREAM_RESPONSE' and result['retryable']


def test_unsupported_format(disk_cache, monkeypatch):
    monkeypatch.setattr(datagov, 'dataset_metadata', lambda d: {'format': 'KML'})
    assert load_dataset(GEO)['error_code'] == 'UNSUPPORTED_FORMAT'


@live
def test_live_geojson_schema_and_sql(disk_cache):
    from server import run_sql
    s = get_dataset_schema(GEO)
    assert s['status'] == 'ok' and s['format'] == 'GEOJSON'
    assert {'BLK_NO', 'POSTAL_COD', '__geojson_geometry'} <= {c['name'] for c in s['columns']}
    assert s['sampleRows'][0]['__geojson_geometry_type']
    assert load_dataset(GEO)['cached']
    assert run_sql('SELECT count(*) FROM dataset_0', [GEO])['rows'] == [[s['rows']]]
    assert run_sql('SELECT BLK_NO, POSTAL_COD, __geojson_geometry FROM dataset_0 LIMIT 1', [GEO])['status'] == 'ok'


def test_geojson_multiple_batches_and_pandas_limit(disk_cache, monkeypatch):
    from server import run_pandas, run_sql
    geo_source(monkeypatch, collection([feature({'n': i}) for i in range(10001)]))
    assert load_dataset(GEO)['rows'] == 10001
    assert run_sql('SELECT SUM(TRY_CAST(n AS BIGINT)) FROM dataset_0', [GEO])['rows'] == [[50005000]]
    assert run_pandas('result = len(df)', [GEO], sql='SELECT * FROM dataset_0')['status'] == 'error'
    assert run_pandas('result = int(df.n.iloc[0])', [GEO], sql='SELECT COUNT(*) AS n FROM dataset_0')['result'] == '10001'


def test_geojson_download_failure_cleanup(disk_cache, monkeypatch):
    geo_source(monkeypatch, collection([]))
    def broken(did, path):
        with open(path, 'w') as f:
            f.write('partial')
        raise OSError('download failed')
    monkeypatch.setattr(datagov, 'download_dataset', broken)
    assert load_dataset(GEO)['status'] == 'error'
    assert not list(disk_cache.glob('geojson-v1/*'))


def test_initiate_ready_url_is_used(tmp_path, monkeypatch):
    calls = []
    def request(url, **kwargs):
        calls.append((url, kwargs))
        if url.endswith('initiate-download'):
            return {'data': {'url': 'https://example.org/signed'}}
        assert url == 'https://example.org/signed'
        assert not kwargs.get('authenticated')
    monkeypatch.setattr(datagov, 'request', request)
    assert datagov.download_dataset(GEO, tmp_path / 'file')
    assert len(calls) == 2


XLSX = 'd_b5802b76f409764c16dde4bf2feb19cd'


def xlsx_source(monkeypatch, rows, change=None):
    from openpyxl import Workbook
    monkeypatch.setattr(datagov, 'dataset_metadata', lambda d: {'format': 'XLSX'})
    monkeypatch.setattr(datagov, 'get_rows', lambda *a, **k: pytest.fail('XLSX requested paging'))
    def download(did, path):
        book = Workbook()
        for row in rows:
            book.active.append(row)
        if change:
            change(book)
        book.save(path)
        book.close()
        return True
    monkeypatch.setattr(datagov, 'download_dataset', download)


def test_xlsx_roundtrip(disk_cache, monkeypatch):
    from datetime import datetime
    from server import run_sql
    rows = [[' ID ', 'n', 'flag', 'when', 'blank'],
            ['001', 2.5, True, datetime(2020, 1, 2, 3, 4), None],
            [None]*5, ['001', 2.5, True, datetime(2020, 1, 2, 3, 4), None]]
    xlsx_source(monkeypatch, rows, lambda b: setattr(b.active.row_dimensions[4], 'hidden', True))
    schema = get_dataset_schema(XLSX)
    assert schema['status'] == 'ok' and schema['format'] == 'XLSX'
    assert schema['sheet'] == 'Sheet' and schema['rows'] == 2
    assert schema['sampleRows'][0] == {' ID ': '001', 'n': '2.5', 'flag': 'true', 'when': '2020-01-02T03:04:00', 'blank': None}
    assert load_dataset(XLSX)['cached'] and load_dataset(XLSX)['sheet'] == 'Sheet'
    monkeypatch.setattr(datagov, 'download_dataset', lambda *a: pytest.fail('cache missed'))
    assert run_sql('SELECT count(*), SUM(TRY_CAST(n AS DOUBLE)) FROM dataset_0', [XLSX])['rows'] == [[2, 5.0]]
    assert run_sql("SELECT * FROM read_csv('/etc/passwd')", [XLSX])['status'] == 'error'


@pytest.mark.parametrize('rows', [[], [[None]], [['a', None, 'c']], [['a', 'A']], [[1]], [['a'], [1, 2]], [['a'], ['=1+1']], [['a'], ['#DIV/0!']]])
def test_xlsx_invalid_atomic(disk_cache, monkeypatch, rows):
    xlsx_source(monkeypatch, rows)
    assert load_dataset(XLSX)['error_code'] == 'INVALID_XLSX'
    assert not list(disk_cache.glob('xlsx-v1/*'))


@pytest.mark.parametrize('hidden', [False, True])
def test_xlsx_multiple_sheets(disk_cache, monkeypatch, hidden):
    def change(book):
        sheet = book.create_sheet('extra')
        if hidden:
            sheet.sheet_state = 'hidden'
    xlsx_source(monkeypatch, [['a'], [1]], change)
    r = load_dataset(XLSX)
    assert r['error_code'] == 'UNSUPPORTED_WORKBOOK' and not r['retryable']
    assert 'extra' in r['message'] and '2' in r['message']


def test_xlsx_header_only(disk_cache, monkeypatch):
    xlsx_source(monkeypatch, [['a', 'b', None]])
    r = get_dataset_schema(XLSX)
    assert r['rows'] == 0 and r['sampleRows'] == []
    assert [c['name'] for c in r['columns']] == ['a', 'b']


def test_xlsx_batches(disk_cache, monkeypatch):
    from server import run_sql, run_pandas
    xlsx_source(monkeypatch, [['n']] + [[i] for i in range(10001)])
    assert load_dataset(XLSX)['rows'] == 10001
    assert run_sql('SELECT SUM(TRY_CAST(n AS BIGINT)) FROM dataset_0', [XLSX])['rows'] == [[50005000]]
    assert run_pandas('result = len(df)', [XLSX], sql='SELECT * FROM dataset_0')['status'] == 'error'


@pytest.mark.parametrize('mode', ['corrupt', 'unavailable', 'broken'])
def test_xlsx_download_failures(disk_cache, monkeypatch, mode):
    xlsx_source(monkeypatch, [])
    def download(did, path):
        if mode == 'unavailable':
            return False
        with open(path, 'w') as f:
            f.write('invalid workbook')
        if mode == 'broken':
            raise OSError('disk failed')
        return True
    monkeypatch.setattr(datagov, 'download_dataset', download)
    r = load_dataset(XLSX)
    assert r['status'] == 'error'
    assert r['error_code'] == {'corrupt': 'INVALID_XLSX', 'unavailable': 'DOWNLOAD_UNAVAILABLE', 'broken': 'OSError'}[mode]
    assert not list(disk_cache.glob('xlsx-v1/*'))


@pytest.mark.parametrize('fmt', ['API', 'PDF'])
def test_api_pdf_unsupported(disk_cache, monkeypatch, fmt):
    monkeypatch.setattr(datagov, 'dataset_metadata', lambda d: {'format': fmt})
    assert get_dataset_schema(XLSX)['error_code'] == 'UNSUPPORTED_FORMAT'
    assert load_dataset(XLSX)['error_code'] == 'UNSUPPORTED_FORMAT'


def test_failed_ingestion_publishes_no_partial_cache(disk_cache, monkeypatch):
    """A load that dies mid-pagination must leave nothing a later call can mistake for complete."""
    monkeypatch.setattr(datagov, "download_dataset", lambda *a: False)

    def dies_halfway(did):
        yield [{"id": "001"}, {"id": "002"}]
        raise httpx.ReadTimeout("upstream went away")

    monkeypatch.setattr(datagov, "iter_rows", dies_halfway)
    assert load_dataset(HDB)["status"] == "error"
    # Published atomically from a temp dir, so there is no file and no leftover work directory.
    assert not (disk_cache / "v2" / (HDB + ".parquet")).exists()
    assert not list((disk_cache / "v2").glob("ingest-*"))
    # The next call must try again rather than read a half-written file.
    monkeypatch.setattr(datagov, "iter_rows", lambda d: iter([[{"id": "001"}, {"id": "002"}]]))
    retried = load_dataset(HDB)
    assert retried["status"] == "ok" and retried["rows"] == 2 and not retried["cached"]


def test_cache_hit_reports_when_it_was_ingested(disk_cache, monkeypatch):
    """A hit proves completeness, not freshness — so the ingest time has to be visible."""
    monkeypatch.setattr(datagov, "download_dataset", lambda *a: False)
    monkeypatch.setattr(datagov, "iter_rows", lambda d: iter([[{"id": "001"}]]))
    first = load_dataset(HDB)
    assert not first["cached"] and first["cachedAt"]
    monkeypatch.setattr(datagov, "iter_rows", lambda d: pytest.fail("cache missed"))
    # Nothing revalidates against the source, so the same timestamp comes back unchanged.
    again = load_dataset(HDB)
    assert again["cached"] and again["cachedAt"] == first["cachedAt"]
