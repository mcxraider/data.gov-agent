# GeoJSON acceptance — 26 October 2026

Implemented attribute analysis with retained geometry JSON. No spatial operations or maps.

The original schema failure was reproduced before changes: metadata succeeded for HDB Existing
Building but tabular list-rows returned HTTP 200 with an empty body, raising JSONDecodeError.

Verification:

- Full dataset-service suite: 46 passed, 2 skipped (gateway credentials absent; opt-in disk spill).
- After the ready-download-URL fix and its new regression test: offline suite 36 passed,
  1 skipped, 12 live tests deselected. The changed download path also passed both live checks below.
- Indexer: all 4 tests passed.
- `verify_geojson.py`: isolated ingestion, independent streaming counts, SQL counts, cache reuse,
  geometry JSON retention, and cgroup memory assertions. See `live-results.txt` for dataset IDs,
  counts, and measured memory. Run with:

```sh
docker compose run --rm -T datagov-mcp python - < docs/geojson-tests-2026-10-26/verify_geojson.py
```

The public AED source initially returned DOWNLOAD_UNAVAILABLE. The second live source was changed
to Licensed Premises for Zero GST Goods. During verification, initiate-download sometimes returned
an immediately ready signed URL; the helper now uses it directly, with a regression test.

Both fresh Hermes prompts were attempted after rebuilding the Hermes image. They exited before
any agent tool execution with `Gateway connection failed; no local fallback`. Captured output is
in `hermes-geojson.txt` and `hermes-hdb.txt`. Consequently SOUL behavior and the original ranking
remain unverified end to end; this startup failure is outside the GeoJSON implementation.

The final datagov-mcp image was rebuilt and the service restarted; its healthcheck passed. The
Hermes image includes the new SOUL. Retrieval configuration and corpus representation are unchanged.
