stage8-a, restricting the same calculation to **4-room flats registered in 2024**, across all towns:

| Flat type | Average resale price (S$) | Transaction count |
|---|---:|---:|
| 4 ROOM | **627,378.13** | **11,988** |

Calculated from [Resale flat prices based on registration date from Jan-2017 onwards](/datasets/d_8b84c4ee58e3cfc0ece0d773c8ca6abc). The average is the arithmetic mean; no included prices were missing or invalid. HDB’s published exclusions, including resales between relatives and of part shares, still apply.

No chart is included because this restriction leaves a single value rather than a trend or category comparison.

## SQL

`dataset_0` = `d_8b84c4ee58e3cfc0ece0d773c8ca6abc`.

```sql
SELECT COUNT(*) AS transaction_count,
       COUNT(*) - COUNT(TRY_CAST("resale_price" AS DOUBLE))
         AS missing_or_invalid_price_count,
       ROUND(AVG(TRY_CAST("resale_price" AS DOUBLE)), 2)
         AS average_price_sgd
FROM dataset_0
WHERE "flat_type" = '4 ROOM'
  AND TRY_CAST("month" || '-01' AS DATE) >= DATE '2024-01-01'
  AND TRY_CAST("month" || '-01' AS DATE) < DATE '2025-01-01';
```

## Sources
- Resale flat prices based on registration date from Jan-2017 onwards — `d_8b84c4ee58e3cfc0ece0d773c8ca6abc` — [data.gov.sg](https://data.gov.sg/datasets/d_8b84c4ee58e3cfc0ece0d773c8ca6abc/view)