"use client";

import { useEffect, useState } from "react";
import { ThinkingOrb } from "thinking-orbs";
import { type Note, type Step, type TraceItem, isNote } from "../trace";
import { formatMs, formatStep } from "./format";
import { toolLabel } from "./toolLabel";

// Consecutive calls of the same tool collapse into one row, like ChatGPT's "Searched 15 websites".
// A narration note is its own row and breaks a run.
function group(items: TraceItem[]) {
  const rows: (Step[] | Note)[] = [];
  for (const s of items) {
    const last = rows.at(-1);
    if (isNote(s)) rows.push(s);
    else if (Array.isArray(last) && last[0].tool === s.tool) last.push(s);
    else rows.push([s]);
  }
  return rows;
}

/**
 * "Worked for 1m 12s ›" with the agent's steps underneath. Open while the agent works, collapsed
 * once the answer starts streaming; the header toggles it either way.
 */
export function Trace({
  steps,
  ms,
  live,
  startedAt,
  answering = false,
}: {
  steps: TraceItem[];
  ms?: number;
  live: boolean;
  startedAt?: number;
  answering?: boolean; // the answer has started streaming
}) {
  const [open, setOpen] = useState(live && !answering);
  const [now, setNow] = useState(() => Date.now());
  // Open only while the agent is working and not yet writing; the first answer token collapses it.
  useEffect(() => setOpen(live && !answering), [live, answering]);
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [live]);

  const elapsed = live ? now - (startedAt ?? now) : ms;
  if (!live && !steps.length && elapsed === undefined) return null;

  return (
    <div className="mb-4">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center gap-1.5 border-b border-slate-200 pb-2 text-left text-sm text-slate-500 hover:text-slate-800"
      >
        {live && <ThinkingOrb state={steps.some((s) => !isNote(s) && s.end === undefined) ? "searching" : "solving"} size={20} theme="light" />}
        <span>
          {live ? "Working" : "Worked"}
          {elapsed !== undefined && ` for ${formatMs(elapsed)}`}
        </span>
        <svg
          viewBox="0 0 24 24"
          className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-90" : ""}`}
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          aria-hidden
        >
          <path d="M9 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && (
        <ol className="mt-3 space-y-2.5 border-l border-slate-200 pl-4 text-sm">
          {!steps.length && <li className="text-slate-500">Thinking…</li>}
          {group(steps).map((row) => {
            if (!Array.isArray(row))
              // What the agent said it would do next, as ChatGPT shows it: plain grey prose.
              return (
                <li key={row.id} className="whitespace-pre-wrap leading-6 text-slate-500">
                  {row.note.replace(/\*\*/g, "")}
                </li>
              );
            const running = row.some((s) => s.end === undefined);
            const failed = row.some((s) => s.error);
            const end = running ? undefined : Math.max(...row.map((s) => s.end!));
            // Short previews are Hermes' own one-line summaries; long ones are code (chart source).
            const previews = row.filter((s) => s.preview && s.preview.length > 80);
            const note = row.length === 1 && row[0].preview && row[0].preview.length <= 80 ? row[0].preview : undefined;
            const head = (
              <>
                <span className={running ? "text-slate-800" : "text-slate-600"}>
                  {toolLabel(row[0].tool, !running)}
                  {running && "…"}
                </span>
                {row.length > 1 && <span className="text-slate-400"> · {row.length}</span>}
                {failed && <span className="text-red-600"> · failed</span>}
                {end !== undefined && <span className="text-slate-400"> · {formatStep(end - row[0].start)}</span>}
                {note && <span className="block text-xs text-slate-400">{note}</span>}
              </>
            );
            return (
              <li key={row[0].id} className="relative">
                <span
                  className={`absolute -left-[21px] top-[7px] h-2 w-2 rounded-full ${
                    failed ? "bg-red-400" : running ? "animate-pulse bg-brand" : "bg-slate-300"
                  }`}
                  aria-hidden
                />
                {previews.length ? (
                  <details className="group">
                    <summary className="cursor-pointer list-none hover:text-slate-900 [&::-webkit-details-marker]:hidden">
                      {head}
                      <span className="ml-1 text-xs text-slate-400 group-open:hidden">show</span>
                    </summary>
                    {previews.map((s) => (
                      <pre
                        key={s.id}
                        className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded-lg bg-slate-50 p-3 font-mono text-xs text-slate-600"
                      >
                        {s.preview}
                      </pre>
                    ))}
                  </details>
                ) : (
                  <div>{head}</div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
