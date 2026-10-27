import Link from "next/link";

export function Logo() {
  return (
    <Link href="/" className="flex items-center gap-2 text-lg tracking-tight text-slate-800">
      <Mark className="h-7 w-7" />
      <span>
        <b className="font-semibold">data</b>.gov.sg <span className="text-brand">agent</span>
      </span>
    </Link>
  );
}

// The hex cluster on its own: the logo's icon, and the "favicon" on data.gov.sg sources.
export const Mark = ({ className }: { className: string }) => (
  <svg viewBox="0 0 32 32" className={className} aria-hidden>
    {[[10, 8], [22, 8], [4, 16], [16, 16], [28, 16], [10, 24], [22, 24]].map(([x, y]) => (
      <polygon
        key={`${x}${y}`}
        transform={`translate(${x} ${y})`}
        points="0,-5 4.3,-2.5 4.3,2.5 0,5 -4.3,2.5 -4.3,-2.5"
        fill="#5b4ce0"
        fillOpacity={x === 16 ? 0.35 : 1}
      />
    ))}
  </svg>
);
