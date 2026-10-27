stage8-a, here are the **average HDB resale prices for transactions registered in 2024**, across all towns. “Average” means the arithmetic mean of individual transaction prices—not an average of town-level averages.

Source: [Resale flat prices based on registration date from Jan-2017 onwards](/datasets/d_8b84c4ee58e3cfc0ece0d773c8ca6abc), selected because it contains individual prices and covers the requested year.

| Flat type | Average resale price (S$) | Transaction count |
|---|---:|---:|
| 1 ROOM | 253,363.64 | 11 |
| 2 ROOM | 340,887.42 | 798 |
| 3 ROOM | 439,928.34 | 6,793 |
| 4 ROOM | 627,378.13 | 11,988 |
| 5 ROOM | 728,665.81 | 6,469 |
| EXECUTIVE | 874,650.59 | 1,767 |
| MULTI-GENERATION | 1,049,000.00 | 6 |

**Total: 27,832 transactions.** All included transactions have valid numeric prices; no source rows have missing or invalid registration months. Interpret the 1-room and multi-generation averages cautiously because their transaction counts are small.

HDB excludes transactions that may not reflect full market prices, such as resales between relatives and resales of part shares. These averages are indicative and do not adjust for location, floor area, storey or remaining lease.

![Average HDB resale price by flat type in 2024, with transaction counts](/api/charts/2cbcbbdeaa0d.png)

## SQL

`dataset_0` maps to `d_8b84c4ee58e3cfc0ece0d773c8ca6abc`. The query runs against the complete loaded dataset.

```sql
WITH parsed AS (
  SELECT "flat_type",
         TRY_CAST("month" || '-01' AS DATE) AS registration_month,
         TRY_CAST("resale_price" AS DOUBLE) AS price_sgd
  FROM dataset_0
)
SELECT "flat_type",
       COUNT(*) AS transaction_count,
       COUNT(price_sgd) AS valid_price_count,
       COUNT(*) - COUNT(price_sgd) AS missing_or_invalid_price_count,
       ROUND(AVG(price_sgd), 2) AS average_price_sgd
FROM parsed
WHERE registration_month >= DATE '2024-01-01'
  AND registration_month < DATE '2025-01-01'
GROUP BY "flat_type"
ORDER BY CASE "flat_type"
  WHEN '1 ROOM' THEN 1
  WHEN '2 ROOM' THEN 2
  WHEN '3 ROOM' THEN 3
  WHEN '4 ROOM' THEN 4
  WHEN '5 ROOM' THEN 5
  WHEN 'EXECUTIVE' THEN 6
  WHEN 'MULTI-GENERATION' THEN 7
  ELSE 8
END;
```

Validation query:

```sql
SELECT COUNT(*) AS source_rows,
       COUNT(*) FILTER (
         WHERE TRY_CAST("month" || '-01' AS DATE) IS NULL
       ) AS invalid_or_missing_month_rows,
       COUNT(*) FILTER (
         WHERE TRY_CAST("month" || '-01' AS DATE) >= DATE '2024-01-01'
           AND TRY_CAST("month" || '-01' AS DATE) < DATE '2025-01-01'
       ) AS transactions_2024
FROM dataset_0;
```

## Chart Python

Executed using the first SQL query’s aggregated result as `df`:

```python
import matplotlib.pyplot as plt
from matplotlib.ticker import FuncFormatter

fig, ax = plt.subplots(figsize=(10, 5.5))
bars = ax.bar(df['flat_type'], df['average_price_sgd'], color='#2475ad')
ax.set_title('Average HDB resale price by flat type, 2024')
ax.set_ylabel('Average resale price (S$)')
ax.yaxis.set_major_formatter(FuncFormatter(lambda x, pos: f'{x:,.0f}'))
ax.set_ylim(0, df['average_price_sgd'].max() * 1.2)

for bar, price, count in zip(
    bars, df['average_price_sgd'], df['transaction_count']
):
    ax.text(
        bar.get_x() + bar.get_width()/2, bar.get_height(),
        f'S${price:,.0f}\nn={count:,}',
        ha='center', va='bottom', fontsize=9
    )

ax.tick_params(axis='x', labelrotation=20)
ax.spines[['top', 'right']].set_visible(False)
fig.text(
    0.5, 0.01,
    'Registration year; arithmetic mean of published transactions',
    ha='center', fontsize=9
)
fig.tight_layout(rect=[0, 0.04, 1, 1])
```

## Sources
- Resale flat prices based on registration date from Jan-2017 onwards — `d_8b84c4ee58e3cfc0ece0d773c8ca6abc` — [data.gov.sg](https://data.gov.sg/datasets/d_8b84c4ee58e3cfc0ece0d773c8ca6abc/view)
- Chart: `2cbcbbdeaa0d.png`