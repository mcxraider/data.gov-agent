"""Build the qmd corpus: one markdown file per data.gov.sg dataset.

The dataset *list* endpoint already carries name + description, so this needs
~467 requests for ~4,670 datasets rather than one call per dataset.
"""

import json
import os
import re
import sys
from concurrent.futures import ThreadPoolExecutor

import httpx

BASE = "https://api-production.data.gov.sg/v2/public/api"
# Bare clients get 403 from this API — the UA filter is real, not flakiness.
HEADERS = {"User-Agent": "wog-datagov-agent/0.1"}
CORPUS = os.environ.get("CORPUS_DIR", "/data/corpus")
CONCURRENCY = 12


def slug(text, maxlen=60):
    s = re.sub(r"[^a-z0-9]+", "-", (text or "").lower()).strip("-")
    return s[:maxlen].strip("-") or "unknown"


def render(ds):
    """Dataset dict -> markdown. Body is name + description, nothing else:
    one dataset, one chunk, so the embedding sees only signal."""
    name = (ds.get("name") or "").strip()
    desc = (ds.get("description") or "").replace("\r\n", "\n").replace("\r", "\n").strip()
    # datasetId is the filename, name is the heading, lastUpdated is noise in
    # the vector — qmd embeds frontmatter verbatim, so only search-worthy keys stay.
    fm = {
        "agency": (ds.get("managedByAgencyName") or "").strip(),
        "format": ds.get("format") or "",
    }
    lines = ["---"]
    for k, v in fm.items():
        lines.append(f"{k}: {json.dumps(v, ensure_ascii=False)}")
    lines += ["---", "", f"# {name}", ""]
    if desc:
        lines += [desc, ""]
    return "\n".join(lines)


def fetch_page(client, page):
    for attempt in range(5):
        try:
            r = client.get(f"{BASE}/datasets", params={"page": page})
            if r.status_code == 429:
                raise httpx.HTTPError("rate limited")
            r.raise_for_status()
            return r.json()["data"]
        except (httpx.HTTPError, KeyError):
            if attempt == 4:
                raise
            # ponytail: fixed backoff, no jitter. 12 workers never tripped a 429 in testing.
            import time

            time.sleep(2**attempt)


def main():
    os.makedirs(CORPUS, exist_ok=True)
    manifest_path = os.path.join(CORPUS, ".manifest.json")
    old = {}
    if os.path.exists(manifest_path):
        with open(manifest_path) as f:
            old = json.load(f)

    with httpx.Client(headers=HEADERS, timeout=60) as client:
        first = fetch_page(client, 1)
        pages = first["pages"]
        print(f"{pages} pages", flush=True)

        datasets = list(first["datasets"])
        with ThreadPoolExecutor(CONCURRENCY) as pool:
            for data in pool.map(lambda p: fetch_page(client, p), range(2, pages + 1)):
                datasets += data["datasets"]

    new, written, skipped, thin = {}, 0, 0, 0
    for ds in datasets:
        if ds.get("status") != "active":
            continue
        did = ds["datasetId"]
        stamp = ds.get("lastUpdatedAt") or ""
        path = os.path.join(CORPUS, slug(ds.get("managedByAgencyName")), f"{did}.md")
        new[did] = {"stamp": stamp, "path": path}

        if not (ds.get("description") or "").strip():
            thin += 1
        if old.get(did, {}).get("stamp") == stamp and os.path.exists(path):
            skipped += 1
            continue
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w") as f:
            f.write(render(ds))
        written += 1

    # Drop files for datasets that vanished, so the index keeps no ghosts.
    removed = 0
    for did, meta in old.items():
        if did not in new and os.path.exists(meta["path"]):
            os.remove(meta["path"])
            removed += 1

    with open(manifest_path, "w") as f:
        json.dump(new, f)

    print(
        f"{len(new)} active datasets: {written} written, {skipped} unchanged, "
        f"{removed} removed, {thin} with no description",
        flush=True,
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
