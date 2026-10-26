"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ThinkingOrb } from "thinking-orbs";
import { Logo } from "../Logo";
import type { Chat, Msg } from "../users";
import { Markdown } from "./Markdown";
import { toolLabel } from "./toolLabel";

const persist = (chat: Chat) =>
  fetch("/api/chats", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat }),
  });

// One per line of the NDJSON stream from /api/chat. See that route for the full contract.
type AgentEvent =
  | { type: "thinking" }
  | { type: "tool"; name: string; done?: boolean }
  | { type: "status"; kind: string; text: string } // Hermes sends "lifecycle", "warn", "compacted"
  | { type: "text"; delta: string }
  | { type: "error"; message: string; partial?: boolean };

export function ChatApp({ menu }: { menu: React.ReactNode }) {
  const router = useRouter();
  const params = useSearchParams();
  const [chats, setChats] = useState<Chat[]>([]);
  const [busy, setBusy] = useState(false);
  // What the streaming agent is doing in chat `id`: null = nothing to show, no `tool` = thinking.
  // `notice` is independent of `tool` — a provider-retry message can arrive mid-tool-call.
  const [status, setStatus] = useState<{ id: string; tool?: string; notice?: string } | null>(null);
  const [input, setInput] = useState("");
  const started = useRef(false);
  const bottom = useRef<HTMLDivElement>(null);

  const currentId = params.get("c");
  const current = chats.find((c) => c.id === currentId);

  // Load history; a ?q= from the landing page starts a fresh conversation (once — Strict Mode runs effects twice).
  useEffect(() => {
    // Merge, don't replace: a ?q= chat may already be streaming before the fetch lands.
    fetch("/api/chats")
      .then((r) => (r.ok ? r.json() : []))
      .then((saved: Chat[]) => setChats((all) => [...all, ...saved.filter((s) => !all.some((a) => a.id === s.id))]));
    const q = params.get("q");
    if (q && !started.current) {
      started.current = true;
      send(q, null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Block body: newer Chrome's scrollIntoView returns a Promise, which React would treat as a cleanup.
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [current?.messages]);

  function update(id: string, fn: (c: Chat) => Chat) {
    setChats((all) => all.map((c) => (c.id === id ? fn(c) : c)));
  }

  async function send(text: string, chat: Chat | null | undefined) {
    if (!text.trim() || busy) return;
    setBusy(true);
    setInput("");
    const id = chat?.id ?? crypto.randomUUID();
    const title = chat?.title ?? text.slice(0, 60);
    const history: Msg[] = [...(chat?.messages ?? []), { role: "user", content: text }];
    let answer = "";
    if (!chat) {
      const fresh: Chat = { id, title, messages: [], updated: Date.now() };
      setChats((all) => [fresh, ...all]);
      router.replace(`/chat?c=${id}`);
    }
    update(id, (c) => ({
      ...c,
      messages: [...history, { role: "assistant", content: "" }],
      updated: Date.now(),
    }));
    setStatus({ id });

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: history }),
      });
      if (!res.ok || !res.body) throw new Error(`Agent returned ${res.status}`);
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        // NDJSON: a chunk can end mid-line, so keep the trailing partial line for the next read.
        const lines = (buf + dec.decode(value, { stream: true })).split("\n");
        buf = lines.pop()!;
        for (const line of lines) {
          if (!line.trim()) continue;
          const e: AgentEvent = JSON.parse(line);
          if (e.type === "thinking") setStatus((s) => ({ id, notice: s?.notice }));
          // A tool's `done` edge clears only that tool, so the rail falls back to "Thinking…".
          // Hermes runs parallel-safe MCP tools concurrently: A's `done` must not blank B's line.
          // ponytail: matched by name, so two same-name calls in parallel clear on the first; key on toolCallId if that shows.
          else if (e.type === "tool")
            setStatus((s) => ({ id, tool: e.done ? (s?.tool === e.name ? undefined : s?.tool) : e.name, notice: s?.notice }));
          // Sticky: why the stream is quiet stays on screen until real text arrives.
          else if (e.type === "status") setStatus((s) => ({ ...s, id, notice: e.text }));
          else if (e.type === "text") {
            answer += e.delta;
            setStatus(null);
            update(id, (c) => ({
              ...c,
              messages: [...history, { role: "assistant", content: answer }],
            }));
          } else if (e.type === "error") {
            // Append, never replace: a budget-exhausted turn sends its usable answer first.
            answer += `${answer ? "\n\n" : ""}**Something went wrong:** ${e.message}`;
            update(id, (c) => ({
              ...c,
              messages: [...history, { role: "assistant", content: answer }],
            }));
          }
        }
      }
    } catch (e) {
      answer = `**Something went wrong:** ${(e as Error).message}`;
      update(id, (c) => ({
        ...c,
        messages: [...history, { role: "assistant", content: answer }],
      }));
    } finally {
      setBusy(false);
      setStatus(null);
      persist({
        id,
        title,
        messages: [...history, { role: "assistant", content: answer }],
        updated: Date.now(),
      });
    }
  }

  const composer = (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          send(input, current);
        }}
        className="flex items-end gap-2 rounded-3xl border border-slate-200 bg-white p-2 pl-5 shadow-[0_2px_12px_rgba(0,0,0,0.08)]"
      >
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send(input, current);
            }
          }}
          rows={1}
          placeholder="Ask anything"
          aria-label="Message the agent"
          className="max-h-40 flex-1 resize-none bg-transparent py-2 text-[15px] outline-none placeholder:text-slate-500"
        />
        <button
          disabled={busy || !input.trim()}
          aria-label="Send"
          className="grid h-10 w-10 place-items-center rounded-full bg-brand text-white disabled:bg-slate-200 disabled:text-slate-400"
        >
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2.5} aria-hidden>
            <path d="M12 19V5M6 11l6-6 6 6" />
          </svg>
        </button>
      </form>
      <p className="mt-2 text-center text-xs text-slate-500">Agent can make mistakes. Check important info.</p>
    </>
  );

  return (
    <div className="flex h-screen">
      <aside className="hidden w-64 shrink-0 flex-col border-r border-slate-100 bg-slate-50 md:flex">
        <div className="px-4 py-5">
          <Logo />
        </div>
        <button
          onClick={() => router.push("/chat")}
          className="mx-3 flex items-center gap-2 rounded-full px-3 py-2 text-sm font-medium hover:bg-slate-200"
        >
          <span className="text-lg leading-none">＋</span> New chat
        </button>
        <p className="mt-6 px-6 text-xs font-medium text-slate-500">Recent</p>
        <nav className="mt-2 flex-1 overflow-y-auto px-3 pb-4">
          {[...chats]
            .sort((a, b) => b.updated - a.updated)
            .map((c) => (
              <button
                key={c.id}
                onClick={() => router.push(`/chat?c=${c.id}`)}
                className={`block w-full truncate rounded-full px-3 py-2 text-left text-sm ${
                  c.id === currentId ? "bg-brand-light text-brand" : "hover:bg-slate-200"
                }`}
              >
                {c.title}
              </button>
            ))}
        </nav>
        <div className="border-t border-slate-200 px-4 py-3">{menu}</div>
      </aside>

      <main className="flex flex-1 flex-col">
        {current ? (
          <>
            <div className="flex-1 overflow-y-auto">
              <div className="mx-auto max-w-3xl px-6 py-10">
                {current.messages.map((m, i) =>
                  m.role === "user" ? (
                    <div key={i} className="mb-6 flex justify-end">
                      <p className="max-w-[80%] whitespace-pre-wrap rounded-3xl bg-slate-100 px-5 py-3">{m.content}</p>
                    </div>
                  ) : (
                    <div key={i} className="mb-10 text-[15px] text-slate-800">
                      {m.content && <Markdown>{m.content}</Markdown>}
                      {status?.id === current.id && i === current.messages.length - 1 && (
                        <div className="text-sm text-slate-500" aria-live="polite">
                          <div className="flex items-center gap-2">
                            <ThinkingOrb
                              state={status.tool ? "searching" : status.notice ? "connecting" : "solving"}
                              size={20}
                              theme="light"
                            />
                            {status.tool ? `${toolLabel(status.tool)}…` : "Thinking…"}
                          </div>
                          {/* Why the stream is quiet: provider retry, fallback switch, compaction. */}
                          {status.notice && <p className="mt-1 pl-7 text-xs text-slate-400">{status.notice}</p>}
                        </div>
                      )}
                    </div>
                  ),
                )}
                <div ref={bottom} />
              </div>
            </div>
            <div className="mx-auto w-full max-w-3xl px-6 pb-4">{composer}</div>
          </>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center px-6">
            <h1 className="mb-8 text-3xl font-semibold tracking-tight">
              What do you want to know about <span className="text-brand">Singapore&apos;s data</span>?
            </h1>
            <div className="w-full max-w-3xl">{composer}</div>
          </div>
        )}
      </main>
    </div>
  );
}
