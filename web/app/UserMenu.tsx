import Link from "next/link";
import { logout } from "./actions";

// Native <details> dropdown: no client JS. `up` opens the menu above (chat sidebar footer).
export function UserMenu({ name, up = false }: { name: string; up?: boolean }) {
  return (
    <details className="group relative">
      <summary className="flex cursor-pointer list-none items-center gap-2 [&::-webkit-details-marker]:hidden">
        <span className="grid h-8 w-8 place-items-center rounded-full bg-brand text-sm font-semibold text-white">
          {name.charAt(0).toUpperCase()}
        </span>
        {up && <span className="truncate text-sm font-medium">{name}</span>}
        <svg viewBox="0 0 24 24" className="h-4 w-4 transition-transform group-open:rotate-180" fill="none" stroke="currentColor" strokeWidth={2.5} aria-hidden>
          <path d={up ? "M6 15l6-6 6 6" : "M6 9l6 6 6-6"} />
        </svg>
      </summary>
      <div
        className={`absolute z-20 w-40 rounded-xl border border-slate-100 bg-white py-2 text-sm shadow-lg ${
          up ? "bottom-full left-0 mb-2" : "right-0 mt-3"
        }`}
      >
        <Link href="/profile" className="block px-4 py-2 hover:bg-slate-50">
          Profile
        </Link>
        <form action={logout}>
          <button className="w-full px-4 py-2 text-left hover:bg-slate-50">Log out</button>
        </form>
      </div>
    </details>
  );
}
