"""Independent checks: run inside datagov-mcp with this script on stdin.
Uses production datagov.py for HTTP and the retained HDB parquet snapshot.
Does not overwrite or refresh caches.
"""
import json
import pandas as pd
import datagov

coe_rows = datagov.fetch_rows('d_69b3380ad7e51aff3a7dcc84eba52b8a')
coe = pd.DataFrame(coe_rows)
a = coe.loc[coe.vehicle_class.eq('Category A')].copy()
a.premium = pd.to_numeric(a.premium)
pre = a.loc[a.month.between('2021-11', '2022-04'), 'premium']
post = a.loc[a.month.between('2022-05', '2022-10'), 'premium']
assert len(pre) == len(post) == 12
print(json.dumps({'COE_pre_mean': pre.mean(), 'COE_post_mean': post.mean(),
                  'COE_increase': post.mean()-pre.mean(),
                  'COE_increase_pct': (post.mean()/pre.mean()-1)*100}))
print(a.loc[a.month.between('2022-04','2022-05'),
            ['month','bidding_no','premium']].to_string(index=False))

mrt_rows = datagov.fetch_rows('d_75248cf2fbf340de6a746dc91ec9223c')
mrt = pd.DataFrame(mrt_rows)
print(mrt.loc[mrt.year.eq('2024') & mrt['mode'].eq('MRT')].to_string(index=False))

hdb = pd.read_parquet('/data/cache/parquet/d_8b84c4ee58e3cfc0ece0d773c8ca6abc.parquet')
h = hdb.loc[hdb.town.eq('PUNGGOL') & hdb.flat_type.eq('4 ROOM')].copy()
h['year'] = h.month.str[:4].astype(int)
h['price'] = pd.to_numeric(h.resale_price)
annual = h.loc[h.year.between(2017,2024)].groupby('year').price.agg(['median','count'])
print(annual.to_string())
print(json.dumps({'HDB_change': annual.loc[2024,'median']-annual.loc[2017,'median'],
                  'HDB_change_pct': (annual.loc[2024,'median']/annual.loc[2017,'median']-1)*100}))
