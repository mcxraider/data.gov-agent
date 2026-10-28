"use client";

import { useState } from "react";
import { Mark } from "../Logo";
import { datagovUrl, type Source } from "./sources";

const SHOWN = 5; // the rest sit behind "N more", like ChatGPT's panel

/** The datasets one answer cited: favicon + site, title, publisher. Each opens the dataset page. */
export function SourcesPanel({ sources, onClose }: { sources: Source[]; onClose: () => void }) {
  const [all, setAll] = useState(false);
  const shown = all ? sources : sources.slice(0, SHOWN);
  return (
    <aside aria-label="Sources" className="fixed inset-0 z-50 flex flex-col bg-white md:static md:w-80 md:shrink-0 md:border-l md:border-slate-200">
      <div className="flex items-center justify-between px-5 py-4">
        <h2 className="flex items-center gap-1.5 font-semibold">
          Sources
          <span
            className="group relative grid h-4 w-4 cursor-help place-items-center rounded-full border border-slate-400 text-[10px] font-semibold text-slate-500"
            tabIndex={0}
          >
            ?
            <span className="pointer-events-none absolute left-1/2 top-6 z-10 w-56 -translate-x-1/2 rounded-xl bg-slate-800 px-3 py-2 text-xs font-normal leading-4 text-white opacity-0 shadow-lg transition-opacity group-hover:opacity-100 group-focus:opacity-100">
              Datasets the agent cited for this answer, from the data.gov.sg catalogue.
            </span>
          </span>
        </h2>
        <button
          type="button"
          aria-label="Close sources"
          onClick={onClose}
          className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
        >
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
            <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
          </svg>
        </button>
      </div>
      <ol className="flex-1 space-y-1 overflow-y-auto px-3 pb-4">
        {shown.map((s) => (
          <li key={s.id} className="group relative">
            <a href={`/datasets/${s.id}`} className="block rounded-xl px-3 py-3 hover:bg-slate-100">
              <span className="flex items-center gap-2 text-xs text-slate-500">
                <Mark className="h-3.5 w-3.5" />
                data.gov.sg
              </span>
              <span className="mt-1.5 block text-[15px] font-semibold leading-5 text-slate-900">{s.name}</span>
              {s.agency && <span className="mt-1 block text-sm text-slate-500">{s.agency}</span>}
            </a>
            {/* Where the link leads, on hover — the dark pill in ChatGPT's panel. */}
            <span className="pointer-events-none absolute left-1/2 top-full z-10 -mt-2 w-max max-w-[17rem] -translate-x-1/2 break-all rounded-2xl bg-slate-800 px-3 py-1.5 text-center text-xs leading-4 text-white opacity-0 shadow-lg transition-opacity delay-300 group-hover:opacity-100">
              {datagovUrl(s.id)}
            </span>
          </li>
        ))}
        {sources.length > SHOWN && (
          <li>
            <button
              type="button"
              onClick={() => setAll((a) => !a)}
              className="flex items-center gap-1 px-3 py-2 text-sm text-slate-600 hover:text-slate-900"
            >
              {all ? "Show less" : `${sources.length - SHOWN} more`}
              <svg
                viewBox="0 0 24 24"
                className={`h-3.5 w-3.5 transition-transform ${all ? "rotate-180" : ""}`}
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                aria-hidden
              >
                <path d="M6 9l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          </li>
        )}
      </ol>
    </aside>
  );
}
