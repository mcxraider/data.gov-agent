"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function SearchBar({ defaultQuery = "" }: { defaultQuery?: string }) {
  const router = useRouter();
  const [q, setQ] = useState(defaultQuery);
  const [agent, setAgent] = useState(false);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (agent && !q.trim()) return;
        router.push(`${agent ? "/chat" : "/datasets"}?q=${encodeURIComponent(q.trim())}`);
      }}
      className={`flex w-full items-center gap-2 rounded-full border-2 bg-white py-1.5 pl-4 pr-1.5 shadow-sm md:pl-6 transition-colors ${
        agent ? "border-brand" : "border-slate-300 focus-within:border-slate-400"
      }`}
    >
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        aria-label={agent ? "Ask the agent" : "Search datasets"}
        placeholder={
          agent ? "Ask anything about Singapore's data" : "Try keywords like: “HDB”, “CPF”, “Houses”"
        }
        className="min-w-0 flex-1 bg-transparent py-1.5 text-base outline-none md:text-[15px] placeholder:text-slate-400"
      />
      <button
        type="button"
        role="switch"
        aria-checked={agent}
        aria-label="Agent mode"
        onClick={() => setAgent(!agent)}
        className={`flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium transition-colors ${
          agent ? "bg-brand text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
        }`}
      >
        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor" aria-hidden>
          <path d="M12 2l1.9 5.6L19.5 9.5l-5.6 1.9L12 17l-1.9-5.6L4.5 9.5l5.6-1.9zM19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z" />
        </svg>
        <span className="hidden sm:inline">Agent</span>
      </button>
      <button
        aria-label={agent ? "Ask" : "Search"}
        className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-brand text-white hover:bg-brand-dark"
      >
        {agent ? (
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2.5} aria-hidden>
            <path d="M5 12h14M13 6l6 6-6 6" />
          </svg>
        ) : (
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2.5} aria-hidden>
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-3.5-3.5" />
          </svg>
        )}
      </button>
    </form>
  );
}
