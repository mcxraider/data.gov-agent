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

export function CopyButton({ text, label, className = "" }: { text: string; label: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      aria-label={copied ? "Copied" : label}
      title={copied ? "Copied" : label}
      onClick={() =>
        navigator.clipboard.writeText(text).then(
          () => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          },
          () => {}, // clipboard denied (insecure origin, embedded frame): no check mark, no error
        )
      }
      className={`rounded-lg p-1.5 ${className}`}
    >
      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
        {copied ? (
          <path d="M5 13l4 4L19 7" strokeLinecap="round" strokeLinejoin="round" />
        ) : (
          <>
            <rect x="9" y="9" width="11" height="11" rx="2" />
            <path d="M5 15V6a2 2 0 0 1 2-2h9" />
          </>
        )}
      </svg>
    </button>
  );
}

export const DatasetIcon = ({ className }: { className: string }) => (
  <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
    <path d="M4 4h16v4H4zM4 10h16v4H4zM4 16h16v4H4z" />
  </svg>
);

type HastNode = { type: string; value?: string; tagName?: string; properties?: { className?: unknown }; children?: HastNode[] };
const textOf = (n: HastNode): string => n.value ?? (n.children ?? []).map(textOf).join("");

// Fenced block: dark card with a language header and a copy button. Plain text, no highlighting.
function CodeBlock({ node }: { node?: HastNode }) {
  const code = node?.children?.find((c) => c.tagName === "code");
  const cls = ([] as unknown[]).concat(code?.properties?.className ?? []).map(String);
  const lang = cls.find((c) => c.startsWith("language-"))?.slice(9);
  if (lang === "sources") return null; // data, not prose: ChatApp shows it behind the Sources button
  const label = !lang ? "Code" : lang === "sql" ? "SQL" : lang[0].toUpperCase() + lang.slice(1);
  const text = (code ? textOf(code) : "").replace(/\n$/, "");
  return (
    <div className="my-4 overflow-hidden rounded-2xl border border-neutral-500 bg-neutral-600 text-neutral-50">
      <div className="flex items-center justify-between px-4 py-2 text-sm text-neutral-200">
        <span className="flex items-center gap-2 font-medium">
          <span className="font-mono text-xs">&lt;/&gt;</span>
          {label}
        </span>
        <CopyButton text={text} label="Copy code" className="text-neutral-200 hover:bg-neutral-500" />
      </div>
      <pre className="overflow-x-auto px-4 pb-4 pt-1 font-mono text-[13px] leading-6">
        <code>{text}</code>
      </pre>
    </div>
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
  pre: ({ node }) => <CodeBlock node={node as HastNode | undefined} />,
  // Inline only: fenced code never reaches here, CodeBlock renders its own <code>.
  code: ({ node: _, ...p }) => <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[0.9em]" {...p} />,
  img: ({ src, alt }) => (src ? <ChartImage src={src} alt={alt ?? ""} /> : null),
  a: ({ href = "", children }) =>
    href.startsWith("/datasets/") ? (
      // Dataset citation -> source chip, like AI mode's inline source pills.
      <Link
        href={href}
        className="mx-0.5 inline-flex max-w-full items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 align-middle text-xs text-slate-600 no-underline hover:bg-brand-light hover:text-brand"
      >
        <DatasetIcon className="h-3 w-3" />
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
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={components} skipHtml>
      {children}
    </ReactMarkdown>
  );
}
