import Link from "next/link";
import { datasetMetadata, sampleRows } from "../../../datagov";

export default async function DatasetPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [meta, rows] = await Promise.all([datasetMetadata(id), sampleRows(id)]);
  const cols = meta.columns.map((c) => c.name);

  return (
    <>
      <Link href="/datasets" className="text-sm text-gov hover:underline">
        ← all datasets
      </Link>

      <h1 className="mt-3 text-2xl font-semibold tracking-tight">{meta.name}</h1>
      <div className="mt-2 flex flex-wrap gap-2 text-xs text-slate-500">
        <span className="rounded bg-gov-light px-2 py-0.5">{meta.managedByAgencyName}</span>
        <span>{meta.format}</span>
        <span className="font-mono">{id}</span>
      </div>

      {meta.description && (
        <p className="mt-4 whitespace-pre-line text-sm leading-relaxed text-slate-700">
          {meta.description}
        </p>
      )}

      <h2 className="mt-8 mb-2 font-semibold">Columns</h2>
      <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="border-b border-slate-300 text-left text-slate-500">
          <tr>
            <th className="py-2 font-medium">Name</th>
            <th className="py-2 font-medium">Title</th>
            <th className="py-2 font-medium">Type</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {meta.columns.map((c) => (
            <tr key={c.name}>
              <td className="break-all py-2 pr-3 font-mono text-xs">{c.name}</td>
              <td className="py-2">{c.columnTitle}</td>
              <td className="py-2 text-slate-500">
                {c.dataType}
                {c.isCategorical && " · categorical"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>

      <h2 className="mt-8 mb-2 font-semibold">Sample rows</h2>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="border-b border-slate-300 text-left text-slate-500">
            <tr>
              {cols.map((c) => (
                <th key={c} className="whitespace-nowrap px-2 py-2 font-medium">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r, i) => (
              <tr key={i}>
                {cols.map((c) => (
                  <td key={c} className="whitespace-nowrap px-2 py-1.5">
                    {r[c]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
