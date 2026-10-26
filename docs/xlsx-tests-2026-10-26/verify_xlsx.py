"""Isolated XLSX ingestion with independent worksheet XML row counts."""
import json
import tempfile
from pathlib import Path
from zipfile import ZipFile
from xml.etree import ElementTree as ET

import datagov
import server

IDS = ['d_b5802b76f409764c16dde4bf2feb19cd', 'd_58ef51877ac0e3018292f6de814af5f7']
NS = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'
with tempfile.TemporaryDirectory() as work:
    server.CACHE = str(Path(work) / 'cache')
    for did in IDS:
        info = server.get_dataset_schema(did)
        assert info['status'] == 'ok', info
        assert info['format'] == 'XLSX'
        path = str(Path(work) / 'independent.xlsx')
        assert datagov.download_dataset(did, path)
        with ZipFile(path) as book:
            strings = []
            if 'xl/sharedStrings.xml' in book.namelist():
                strings = [''.join(n.text or '' for n in item.iter(NS + 't'))
                           for item in ET.fromstring(book.read('xl/sharedStrings.xml'))]
            count, first = 0, None
            with book.open('xl/worksheets/sheet1.xml') as source:
                for _, node in ET.iterparse(source, events=('end',)):
                    if node.tag != NS + 'row':
                        continue
                    if node.get('r') != '1':
                        values = []
                        for cell in node:
                            v = cell.find(NS + 'v')
                            value = v.text if v is not None else ''.join(n.text or '' for n in cell.iter(NS + 't')) or None
                            if cell.get('t') == 's' and value is not None:
                                value = strings[int(value)]
                            values.append(value)
                        if any(v is not None for v in values):
                            count += 1
                            if first is None:
                                first = values[0]
                    node.clear()
        assert count == info['rows']
        assert server.run_sql('SELECT COUNT(*) FROM dataset_0', [did])['rows'] == [[count]]
        assert info['sampleRows'][0][info['columns'][0]['name']] == first
        assert server.load_dataset(did)['cached']
        print(json.dumps({'datasetId': did, 'rows': count, 'sheet': info['sheet'],
                          'independentCountMatches': True, 'firstValueMatches': True}), flush=True)
    cgroup = Path('/sys/fs/cgroup')
    limit = int((cgroup / 'memory.max').read_text())
    peak = int((cgroup / 'memory.peak').read_text())
    events = dict(line.split() for line in (cgroup / 'memory.events').read_text().splitlines())
    assert peak <= limit <= 2 * 1024**3 and int(events['oom_kill']) == 0
    print(json.dumps({'memoryLimitBytes': limit, 'memoryPeakBytes': peak, 'oomKills': 0}))
