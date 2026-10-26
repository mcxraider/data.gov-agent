"""Run in datagov-mcp: isolated live ingestion and independent source counts."""
import json
import tempfile
from pathlib import Path

import ijson
import datagov
import server

IDS = ['d_16b157c52ed637edd6ba1232e026258d', 'd_5979a6d853c891740c9059cfa366e64e']
with tempfile.TemporaryDirectory() as work:
    server.CACHE = str(Path(work) / 'cache')
    for did in IDS:
        schema = server.get_dataset_schema(did)
        assert schema['status'] == 'ok', schema
        assert schema['format'] == 'GEOJSON'
        source = str(Path(work) / 'independent.geojson')
        assert datagov.download_dataset(did, source)
        with open(source, 'rb') as f:
            count = sum(1 for _ in ijson.items(f, 'features.item'))
        query = server.run_sql('SELECT COUNT(*) FROM dataset_0', [did])
        assert query['rows'] == [[count]] and schema['rows'] == count
        assert server.load_dataset(did)['cached']
        geometry = server.run_sql('SELECT __geojson_geometry FROM dataset_0 WHERE __geojson_geometry IS NOT NULL LIMIT 1', [did])
        assert json.loads(geometry['rows'][0][0])['type']
        if did == IDS[0]:
            assert {'BLK_NO', 'POSTAL_COD'} <= {c['name'] for c in schema['columns']}
        print(json.dumps({'datasetId': did, 'name': schema['name'], 'features': count,
                          'countMatches': True, 'geometryRetained': True}), flush=True)
    cgroup = Path('/sys/fs/cgroup')
    if (cgroup / 'memory.max').exists():
        maximum = int((cgroup / 'memory.max').read_text())
        peak = int((cgroup / 'memory.peak').read_text())
        events = dict(line.split() for line in (cgroup / 'memory.events').read_text().splitlines())
        assert peak <= maximum <= 2 * 1024**3
        assert int(events['oom_kill']) == 0
        print(json.dumps({'memoryLimitBytes': maximum, 'memoryPeakBytes': peak, 'oomKills': 0}))
