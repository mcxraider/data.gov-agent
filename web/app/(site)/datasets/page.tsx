import Link from "next/link";
import { searchDatasets } from "../../datagov";
import { SearchBar } from "../../SearchBar";

export default async function DatasetsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const { q = "" } = await searchParams;
  const datasets = await searchDatasets(q);

  return (
    <>
      <div className="mb-8">
        <SearchBar defaultQuery={q} />
      </div>

      <p className="mb-4 text-sm text-slate-500">
        {datasets.length} dataset{datasets.length === 1 ? "" : "s"}
        {q && ` matching “${q}”`}
      </p>

      <ul className="divide-y divide-slate-200">
        {datasets.map((d) => (
          <li key={d.datasetId} className="py-4">
            <Link
              href={`/datasets/${d.datasetId}`}
              className="font-medium text-gov hover:underline"
            >
              {d.name}
            </Link>
            <div className="mt-1 flex flex-wrap gap-2 text-xs text-slate-500">
              <span className="rounded bg-gov-light px-2 py-0.5">{d.managedByAgencyName}</span>
              <span>{d.format}</span>
              <span>updated {d.lastUpdatedAt?.slice(0, 10)}</span>
            </div>
            {d.description && (
              <p className="mt-2 line-clamp-2 text-sm text-slate-600">
                {d.description.replace(/\r\n/g, " ").slice(0, 220)}
              </p>
            )}
          </li>
        ))}
      </ul>

      {datasets.length === 0 && (
        <p className="py-12 text-center text-slate-500">
          Nothing matched. Try a broader term.
        </p>
      )}
    </>
  );
}
