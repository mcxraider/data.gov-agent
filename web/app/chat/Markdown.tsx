"use client";

import Link from "next/link";
import { useState } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

// Pulsing placeholder until the chart downloads, then the plain <img>. A missing file says so
// rather than leaving the loader spinning or showing a broken-image icon: the agent reported a
// chart, so silence would read as "still loading" forever.
function ChartImage({ src, alt }: { src: string; alt: string }) {
  const [state, setState] = useState<"loading" | "loaded" | "failed">("loading");
  if (state === "failed")
    return (
      <p className="my-4 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
        The chart{alt ? ` “${alt}”` : ""} could not be loaded. It may have been cleared from{" "}
        <code className="text-xs">data/charts</code>; ask again to regenerate it.
      </p>
    );
  return (
    <>
      {state === "loading" && (
        <div
          role="img"
          aria-label={alt || "Loading chart"}
          aria-busy
          className="my-4 aspect-video w-full animate-pulse rounded-lg border border-slate-200 bg-slate-100"
        />
      )}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt={alt}
        hidden={state !== "loaded"}
        onLoad={() => setState("loaded")}
        onError={() => setState("failed")}
        className="my-4 rounded-lg border border-slate-200"
      />
    </>
  );
}

// Module scope on purpose: an inline object gives every override a new identity per streamed chunk,
// which remounts them (and would restart the chart loader on every token).
const components: Components = {
  h1: ({ node: _, ...p }) => <h2 className="mb-2 mt-6 text-xl font-semibold" {...p} />,
  h2: ({ node: _, ...p }) => <h2 className="mb-2 mt-6 text-xl font-semibold" {...p} />,
  h3: ({ node: _, ...p }) => <h3 className="mb-2 mt-5 text-lg font-semibold" {...p} />,
  // An image on its own line is a lone <img> in a <p>; drop the <p>, the chart loader renders <div>s.
  p: ({ node, ...p }) =>
    node?.children.length === 1 && node.children[0].type === "element" && node.children[0].tagName === "img" ? (
      <>{p.children}</>
    ) : (
      <p className="my-3 leading-7" {...p} />
    ),
  ul: ({ node: _, ...p }) => <ul className="my-3 list-disc space-y-2 pl-6 leading-7" {...p} />,
  ol: ({ node: _, ...p }) => <ol className="my-3 list-decimal space-y-2 pl-6 leading-7" {...p} />,
  table: ({ node: _, ...p }) => (
    <div className="my-4 overflow-x-auto rounded-lg border border-slate-200">
      <table className="w-full text-sm" {...p} />
    </div>
  ),
  th: ({ node: _, ...p }) => <th className="bg-slate-50 px-3 py-2 text-left font-medium" {...p} />,
  td: ({ node: _, ...p }) => <td className="border-t border-slate-100 px-3 py-2" {...p} />,
  img: ({ src, alt }) => (src ? <ChartImage src={src} alt={alt ?? ""} /> : null),
  a: ({ href = "", children }) =>
    href.startsWith("/datasets/") ? (
      // Dataset citation -> source chip, like AI mode's inline source pills.
      <Link
        href={href}
        className="mx-0.5 inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 align-middle text-xs text-slate-600 no-underline hover:bg-brand-light hover:text-brand"
      >
        <svg viewBox="0 0 24 24" className="h-3 w-3" fill="currentColor" aria-hidden>
          <path d="M4 4h16v4H4zM4 10h16v4H4zM4 16h16v4H4z" />
        </svg>
        {children}
      </Link>
    ) : (
      <a href={href} className="text-blue-700 underline">
        {children}
      </a>
    ),
};

export function Markdown({ children }: { children: string }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
      {children}
    </ReactMarkdown>
  );
}
