// Server-side only. The API 403s default Python/bot user agents and isn't
// CORS-open, so every call here runs from a server component.
const BASE = "https://api-production.data.gov.sg/v2/public/api";
const HEADERS = { "User-Agent": "wog-datagov-agent/0.1" };

export type Dataset = {
  datasetId: string;
  name: string;
  description: string;
  format: string;
  managedByAgencyName: string;
  lastUpdatedAt: string;
};

export type Column = {
  name: string;
  columnTitle: string;
  dataType: string;
  isCategorical: boolean;
};

async function get(path: string) {
  const r = await fetch(`${BASE}${path}`, {
    headers: HEADERS,
    next: { revalidate: 3600 },
  });
  if (!r.ok) throw new Error(`data.gov.sg ${path} -> ${r.status}`);
  return r.json();
}

export async function listDatasets(page = 1) {
  const { data } = await get(`/datasets?page=${page}`);
  return { datasets: data.datasets as Dataset[], pages: data.pages as number };
}

/** The API has no server-side search, so we pull every page and filter locally.
 * ~470 pages × 10 datasets; each page fetch is cached for an hour by the
 * `revalidate` above, so only the first search pays the ~12s.
 * ponytail: substring match. Point this at the qmd service for real ranked search. */
export async function searchDatasets(q: string) {
  const { datasets: first, pages: total } = await listDatasets(1);
  const all = [...first];
  // In batches of 12: ~470 fetches at once exhausts sockets and trips proxies.
  for (let p = 2; p <= total; p += 12) {
    const batch = await Promise.all(
      Array.from({ length: Math.min(12, total - p + 1) }, (_, i) => listDatasets(p + i)),
    );
    batch.forEach((b) => all.push(...b.datasets));
  }
  if (!q) return all.filter((d) => d.name).slice(0, 30);
  const needle = q.toLowerCase();
  return all
    .filter(
      (d) =>
        (d.name ?? "").toLowerCase().includes(needle) ||
        (d.description ?? "").toLowerCase().includes(needle) ||
        (d.managedByAgencyName ?? "").toLowerCase().includes(needle),
    )
    .slice(0, 30);
}

export async function datasetMetadata(id: string) {
  const { data } = await get(`/datasets/${id}/metadata`);
  const cm = data.columnMetadata ?? {};
  // Keyed by opaque column ids: `order` is display order, `metaMapping` has the
  // name/type per id (`map` is only id -> name).
  const mapping: Record<string, Column> = cm.metaMapping ?? {};
  const order: string[] = cm.order ?? Object.keys(mapping);
  return {
    ...(data as Dataset),
    columns: order.map((id) => mapping[id]).filter(Boolean),
  };
}

export async function sampleRows(id: string, limit = 10) {
  const { data } = await get(`/datasets/${id}/list-rows?limit=${limit}&offset=0`);
  return data.rows as Record<string, string>[];
}
