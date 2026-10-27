"""Independent arithmetic against the retained Stage 8 input; run inside datagov-mcp."""
import hashlib
import json
from pathlib import Path
import pandas as pd

p = Path('/data/cache/parquet/v2/d_8b84c4ee58e3cfc0ece0d773c8ca6abc.parquet')
df = pd.read_parquet(p)
selected = df[df['month'].astype(str).str.startswith('2024-')].copy()
selected['resale_price'] = pd.to_numeric(selected['resale_price'])
result = selected.groupby('flat_type')['resale_price'].agg(['count', 'mean', 'sum']).reset_index()
assert len(selected) == 27832, 'Input changed: compare captured SHA before interpreting results'
print(json.dumps({'source_rows': len(df), 'rows_2024': len(selected),
                  'parquet_sha256': hashlib.sha256(p.read_bytes()).hexdigest(),
                  'by_flat_type': result.to_dict('records')}, indent=2))
