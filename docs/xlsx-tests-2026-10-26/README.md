# XLSX acceptance — 26 October 2026

Supports exactly one sheet with string headers in row 1. Multiple sheets (including hidden
sheets), formulas, Excel error cells, and ambiguous headers are rejected. API and PDF remain
searchable but unsupported for analysis; this is explicit in README and SOUL.

Verification:

- Offline dataset-service suite: 54 passed, 1 skipped, 12 live tests deselected.
- Indexer: all 4 tests passed.
- `verify_xlsx.py` loads both live sources into an isolated cache, independently parses the
  original worksheet XML, compares row counts and first-column sample values, checks SQL counts
  and cache reuse, and asserts cgroup memory limits. Results are in `live-results.txt`.
- Full dataset-service suite: 65 passed, 2 skipped (gateway credentials absent and opt-in
  disk-spill exercise). Results are captured in `test-results.txt`.

```sh
docker compose run --rm -T datagov-mcp python - < docs/xlsx-tests-2026-10-26/verify_xlsx.py
```

The datagov-mcp and Hermes images were rebuilt and the dataset service restarted healthy.
A fresh Hermes XLSX prompt was attempted, but failed before tools with
`Gateway connection failed; no local fallback`. See `hermes-xlsx.txt`. Agent behavior remains
unverified end to end because of this existing startup blocker.

No corpus rebuild, cache deletion, additional privileges, or API/PDF adapters were introduced.
