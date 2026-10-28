"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { ThinkingOrb } from "thinking-orbs";
import { Logo } from "../Logo";
import type { AppEvent } from "../turns";
import { type Note, type TraceItem, isNote } from "../trace";
import { CopyButton, DatasetIcon, Markdown } from "./Markdown";
import { datagovUrl, parseSources, type Source } from "./sources";
import { SourcesPanel } from "./SourcesPanel";
import { Trace } from "./Trace";

// What /api/chats returns: display history plus app-facing turn metadata. No Hermes identifiers.
type TurnSummary = {
  requestId: string;
  admission: "admitting" | "admitted" | "rejected";
  status?: string;
  stopRequested?: boolean;
  notice?: string;
  created?: number;
};
type TraceView = { trace?: TraceItem[]; ms?: number };
type ChatView = {
  id: string;
  title: string;
  messages: { role: "user" | "assistant"; content: string }[];
  updated: number;
  live: boolean;
  turn?: TurnSummary | null;
  traces?: Record<number, TraceView>; // keyed by assistant message index
};

const UNRESOLVED = (t?: TurnSummary | null) =>
  !!t && t.admission !== "rejected" && !["completed", "failed", "cancelled", "interrupted"].includes(t.status ?? "");

// Per-chat live state. Keyed by chat id, so switching chats never mixes two turns' progress.
type Live = {
  requestId: string;
  steps: TraceItem[]; // tool steps keyed by tool_call_id, plus narration notes, in order
  startedAt: number;
  notice?: string;
  recovering?: boolean;
  text: string; // provisional; a `final` snapshot replaces it
  streaming: boolean;
};

export function ChatApp({ menu }: { menu: React.ReactNode }) {
  const router = useRouter();
  const params = useSearchParams();
  const [chats, setChats] = useState<ChatView[]>([]);
  const [live, setLive] = useState<Record<string, Live>>({});
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sourcesOpen, setSourcesOpen] = useState<Source[] | null>(null);
  const [navOpen, setNavOpen] = useState(false); // the chat list, as a drawer below md
  const started = useRef(false);
  const observing = useRef(new Set<string>());
  const polling = useRef(new Set<string>());
  const bottom = useRef<HTMLDivElement>(null);
  const chatsRef = useRef(chats);
  chatsRef.current = chats;

  const currentId = params.get("c");
  const current = chats.find((c) => c.id === currentId);
  const currentLive = currentId ? live[currentId] : undefined;
  const busy = !!current && (currentLive?.streaming || UNRESOLVED(current.turn));

  const patchLive = useCallback(
    (id: string, fn: (l: Live) => Live) => setLive((all) => (all[id] ? { ...all, [id]: fn(all[id]) } : all)),
    [],
  );

  const load = useCallback(async () => {
    const res = await fetch("/api/chats");
    if (!res.ok) return [] as ChatView[];
    const saved: ChatView[] = await res.json();
    setChats(saved);
    return saved;
  }, []);

  // Reconcile one chat's turn from the server. The server recovers an uncertain admission and
  // polls Hermes; this only reads the answer.
  const recheck = useCallback(async (chatId: string) => {
    const res = await fetch(`/api/chats/${chatId}/run`).catch(() => null);
    if (!res?.ok) return null;
    const { turn, content, ...trace } = (await res.json()) as { turn: TurnSummary | null; content?: string } & TraceView;
    // A reply about another turn is stale: sending a follow-up fires this while the POST that
    // reserves the new turn is still in flight, and the server then still reports the previous
    // one. Writing it would paste the previous answer into the new turn's empty message.
    const mine = chatsRef.current.find((c) => c.id === chatId)?.turn;
    if (turn && mine && turn.requestId !== mine.requestId) return null;
    setChats((all) =>
      all.map((c) =>
        c.id === chatId
          ? {
              ...c,
              turn,
              messages:
                content === undefined
                  ? c.messages
                  : c.messages.map((m, i) => (i === c.messages.length - 1 ? { ...m, content } : m)),
              traces: content === undefined ? c.traces : { ...c.traces, [c.messages.length - 1]: trace },
            }
          : c,
      ),
    );
    if (turn && !UNRESOLVED(turn))
      setLive((all) => {
        const { [chatId]: _, ...rest } = all;
        return rest;
      });
    return turn;
  }, []);

  // Bounded backoff after the event stream is lost: status is authoritative and can recover the
  // whole answer without replay. It gives up rather than polling forever — the turn stays visible
  // and blocked, with a manual recheck — and never re-asks the question.
  const pollUntilSettled = useCallback(
    async (chatId: string) => {
      if (polling.current.has(chatId)) return;
      polling.current.add(chatId);
      try {
        for (const wait of [2000, 4000, 8000, 15000, 30000, 30000]) {
          await new Promise((r) => setTimeout(r, wait));
          const turn = await recheck(chatId);
          if (turn && !UNRESOLVED(turn)) return;
        }
        patchLive(chatId, (l) => ({ ...l, notice: "Still unresolved. Use Recheck when you want to look again." }));
      } finally {
        polling.current.delete(chatId);
      }
    },
    [patchLive, recheck],
  );

  // Observe one chat's current turn. Reconnection-safe: the server replaces provisional text with
  // an authoritative snapshot, so a missing prefix can only ever be temporary.
  const observe = useCallback(
    async (chatId: string, requestId: string, startedAt = Date.now()) => {
      if (observing.current.has(chatId)) return;
      observing.current.add(chatId);
      setLive((all) => ({
        ...all,
        // Steps restart empty: the server replays the run from its first event.
        [chatId]: { requestId, steps: [], startedAt, text: all[chatId]?.text ?? "", streaming: true },
      }));
      try {
        const res = await fetch(`/api/chats/${chatId}/events?requestId=${encodeURIComponent(requestId)}`);
        if (!res.ok || !res.body) throw new Error(`Agent returned ${res.status}`);
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          // NDJSON: a chunk can end mid-line, so keep the trailing partial for the next read.
          const lines = (buf + dec.decode(value, { stream: true })).split("\n");
          buf = lines.pop()!;
          for (const line of lines) {
            if (!line.trim()) continue;
            const e: AppEvent & { content?: string } = JSON.parse(line);
            if (e.type === "tool") {
              // Keyed on tool_call_id when Hermes supplies one; the name is the fallback.
              const id = e.id ?? e.name;
              const at = e.at ?? Date.now();
              patchLive(chatId, (l) => {
                if (e.done)
                  return {
                    ...l,
                    steps: l.steps.map((s) =>
                      !isNote(s) && s.id === id && s.end === undefined
                        ? { ...s, end: at, ...(e.error ? { error: true } : {}) }
                        : s,
                    ),
                  };
                if (l.steps.some((s) => s.id === id)) return l;
                // Text followed by a tool call was narration, not the answer: file it in the trace
                // (the server applies the same rule when it saves) and start the answer afresh.
                const note = l.text.trim();
                return {
                  ...l,
                  text: note ? "" : l.text,
                  steps: [
                    ...l.steps,
                    ...(note ? [{ id: `note-${l.steps.length}`, note, start: at }] : []),
                    { id, tool: e.name, start: at, ...(e.preview ? { preview: e.preview } : {}) },
                  ],
                };
              });
            }
            else if (e.type === "status") patchLive(chatId, (l) => ({ ...l, notice: e.text }));
            else if (e.type === "recovering")
              patchLive(chatId, (l) => ({ ...l, recovering: true, notice: e.text }));
            else if (e.type === "text")
              // Ignored while recovering: the buffer lost the start, so appending would misorder.
              patchLive(chatId, (l) => (l.recovering ? l : { ...l, text: l.text + e.delta, notice: undefined }));
            else if (e.type === "final") {
              // Authoritative and already persisted server-side.
              setChats((all) =>
                all.map((c) =>
                  c.id === chatId
                    ? {
                        ...c,
                        messages: c.messages.map((m, i) =>
                          i === c.messages.length - 1 ? { ...m, content: e.content ?? "" } : m,
                        ),
                        turn: c.turn ? { ...c.turn, status: e.status } : c.turn,
                        traces: { ...c.traces, [c.messages.length - 1]: { trace: e.trace, ms: e.ms } },
                      }
                    : c,
                ),
              );
              setLive((all) => {
                const { [chatId]: _, ...rest } = all;
                return rest;
              });
            } else if (e.type === "detached") {
              // Execution may be fine; keep the text already rendered and say what we know, then
              // let status polling settle it.
              patchLive(chatId, (l) => ({ ...l, notice: e.message, streaming: false }));
              pollUntilSettled(chatId);
            }
          }
        }
      } catch (e) {
        patchLive(chatId, (l) => ({ ...l, notice: `Lost the connection: ${(e as Error).message}`, streaming: false }));
        pollUntilSettled(chatId);
      } finally {
        observing.current.delete(chatId);
        patchLive(chatId, (l) => ({ ...l, streaming: false }));
        // Server state is the truth about whether this turn is over.
        const saved = await load();
        if (UNRESOLVED(saved.find(c => c.id === chatId)?.turn)) pollUntilSettled(chatId);
      }
    },
    [load, patchLive, pollUntilSettled],
  );

  const send = useCallback(
    async (text: string, chat: ChatView | null | undefined) => {
      if (!text.trim()) return;
      setError(null);
      setInput("");
      let target = chat;
      if (!target?.live) {
        const res = await fetch("/api/chats", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: text.slice(0, 60) }),
        });
        if (!res.ok) return setError("Could not start a chat.");
        target = { ...(await res.json()), turn: null };
        setChats((all) => [target!, ...all]);
        router.replace(`/chat?c=${target!.id}`);
      }
      const chatId = target!.id;
      // One request id per intended user turn: a double-click or a retried fetch reuses it, and
      // the server converges on the same turn instead of asking twice.
      const requestId = crypto.randomUUID();
      setChats((all) =>
        all.map((c) =>
          c.id === chatId
            ? {
                ...c,
                messages: [...c.messages, { role: "user", content: text }, { role: "assistant", content: "" }],
                turn: { requestId, admission: "admitting", created: Date.now() },
              }
            : c,
        ),
      );
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, requestId, message: text }),
      }).catch(() => null);
      if (!res?.ok) {
        const msg = (await res?.json().catch(() => null))?.error ?? "The agent backend is unavailable.";
        setError(msg);
        await load();
        return;
      }
      await observe(chatId, requestId);
    },
    [load, observe, router],
  );

  // History, then a ?q= from the landing page starts a fresh conversation (once — Strict Mode
  // runs effects twice, and a second run here would be a duplicate question).
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const q = params.get("q");
    // Only the ?q= case acts here. Reattaching to a run in progress is the next effect's job,
    // for the chat actually on screen: an unobserved run keeps executing either way, and the
    // server reconciles it on the next read, so there is nothing to gain from holding a stream
    // open per background chat.
    load().then(() => {
      if (q) send(q, null);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Reopening an active chat: reconcile before the composer is usable, then reattach. The server
  // has the truth — a run may have finished while this tab was elsewhere, or while web was down.
  useEffect(() => {
    if (!currentId || !current) return;
    const turn = current.turn;
    if (!turn || !UNRESOLVED(turn)) return;
    if (observing.current.has(currentId) || polling.current.has(currentId)) return;
    recheck(currentId).then((fresh) => {
      if (fresh && UNRESOLVED(fresh) && fresh.status !== "unknown") observe(currentId, fresh.requestId, fresh.created);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentId, current?.id, current?.turn?.requestId]);

  // The panel belongs to one answer; switching chats closes it. Esc closes it too.
  useEffect(() => setSourcesOpen(null), [currentId]);
  useEffect(() => {
    if (!sourcesOpen && !navOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setSourcesOpen(null);
      setNavOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sourcesOpen, navOpen]);

  // Block body: newer Chrome's scrollIntoView returns a Promise, which React would treat as a cleanup.
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [current?.messages, currentLive?.text]);

  async function stop() {
    if (!currentId || !current?.turn) return;
    await fetch(`/api/chats/${currentId}/stop`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requestId: current.turn.requestId }),
    }).catch(() => null);
    patchLive(currentId, (l) => ({ ...l, notice: "Stopping — a running query may take a moment to wind down." }));
    await load();
  }

  async function acknowledge() {
    if (!currentId) return;
    setError(null);
    const res = await fetch(`/api/chats/${currentId}/resolve`, { method: "POST" }).catch(() => null);
    if (!res?.ok) setError((await res?.json().catch(() => null))?.error ?? "Could not resolve the run.");
    await recheck(currentId);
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
            // On a touch keyboard Enter is a newline; the send button sends.
            if (e.key === "Enter" && !e.shiftKey && !matchMedia("(pointer: coarse)").matches) {
              e.preventDefault();
              if (!busy) send(input, current);
            }
          }}
          rows={1}
          enterKeyHint="send"
          placeholder={current && !current.live ? "Saved transcript — start a new chat to ask" : "Ask anything"}
          aria-label="Message the agent"
          disabled={!!current && !current.live}
          className="max-h-40 min-w-0 flex-1 resize-none bg-transparent py-2 text-base outline-none md:text-[15px] placeholder:text-slate-500"
        />
        {busy ? (
          <button
            type="button"
            onClick={stop}
            aria-label="Stop"
            className="grid h-10 w-10 place-items-center rounded-full bg-slate-800 text-white"
          >
            <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="currentColor" aria-hidden>
              <rect x="5" y="5" width="14" height="14" rx="2" />
            </svg>
          </button>
        ) : (
          <button
            disabled={!input.trim() || (!!current && !current.live)}
            aria-label="Send"
            className="grid h-10 w-10 place-items-center rounded-full bg-brand text-white disabled:bg-slate-200 disabled:text-slate-400"
          >
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2.5} aria-hidden>
              <path d="M12 19V5M6 11l6-6 6 6" />
            </svg>
          </button>
        )}
      </form>
      {error && <p className="mt-2 text-center text-xs text-red-600">{error}</p>}
      {current?.turn?.notice && <p className="mt-2 text-center text-xs text-amber-700">{current.turn.notice}</p>}
      {current && UNRESOLVED(current.turn) && !currentLive?.streaming && current.turn?.status !== "unknown" && (
        <button type="button" onClick={() => recheck(current.id)} className="mt-2 text-sm text-brand underline">
          Recheck status
        </button>
      )}
      <p className="mt-2 hidden text-center text-xs text-slate-500 sm:block">Agent can make mistakes. Check important info.</p>
    </>
  );

  return (
    <div className="flex h-dvh">
      {navOpen && <div className="fixed inset-0 z-30 bg-black/30 md:hidden" onClick={() => setNavOpen(false)} aria-hidden />}
      <aside
        className={`${navOpen ? "fixed inset-y-0 left-0 z-40 flex w-72 shadow-xl" : "hidden"} shrink-0 flex-col border-r border-slate-100 bg-slate-50 md:static md:flex md:w-64 md:shadow-none`}
      >
        <div className="px-4 py-5">
          <Logo />
        </div>
        <button
          onClick={() => {
            setNavOpen(false);
            router.push("/chat");
          }}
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
                onClick={() => {
                  setNavOpen(false);
                  router.push(`/chat?c=${c.id}`);
                }}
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

      <main className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-2 border-b border-slate-100 px-2 py-2 md:hidden">
          <button
            type="button"
            onClick={() => setNavOpen(true)}
            aria-label="Open chats"
            aria-expanded={navOpen}
            className="rounded-lg p-2 text-slate-600 hover:bg-slate-100"
          >
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden>
              <path d="M4 7h16M4 12h16M4 17h16" strokeLinecap="round" />
            </svg>
          </button>
          <div className="min-w-0 flex-1 truncate text-sm font-medium">{current ? current.title : <Logo />}</div>
          <button
            type="button"
            onClick={() => router.push("/chat")}
            aria-label="New chat"
            className="rounded-lg p-2 text-xl leading-none text-slate-600 hover:bg-slate-100"
          >
            ＋
          </button>
        </div>
        {current ? (
          <>
            <div className="flex-1 overflow-y-auto">
              <div className="mx-auto max-w-3xl px-4 py-6 break-words md:px-6 md:py-10">
                {!current.live && current.messages.length > 0 && (
                  <div className="mb-8 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
                    Saved transcript. The agent kept no working context for it, so it can be read but not
                    continued.{" "}
                    <button onClick={() => router.push("/chat")} className="font-medium text-brand hover:underline">
                      Start a new chat
                    </button>
                  </div>
                )}
                {current.messages.map((m, i) => {
                  const last = i === current.messages.length - 1;
                  // Provisional text is the live stream's; a `final` snapshot has already replaced it.
                  const raw = last && currentLive?.text && !m.content ? currentLive.text : m.content;
                  const { sources, text: body } = parseSources(raw);
                  const copyText = sources.length
                    ? `${body}\n\nSources:\n${sources.map((s) => `- ${s.name} (${s.id}): ${datagovUrl(s.id)}`).join("\n")}`
                    : body;
                  return m.role === "user" ? (
                    <div key={i} className="mb-6 flex justify-end">
                      <p className="max-w-[80%] whitespace-pre-wrap rounded-3xl bg-slate-100 px-5 py-3">{m.content}</p>
                    </div>
                  ) : (
                    <div key={i} className="mb-10 text-[15px] text-slate-800">
                      {last && currentLive ? (
                        // Live: each narration closes the work before it, and the work that
                        // follows gets its own "Working…" below the text. The saved trace merges
                        // them back into one panel once the run ends.
                        segments(currentLive.steps).map((seg, j, all) =>
                          seg.note ? (
                            <div key={seg.note.id}>
                              {seg.steps.length > 0 && (
                                <Trace steps={seg.steps} ms={seg.note.start - seg.steps[0].start} live={false} />
                              )}
                              <div className="mb-4">
                                <Markdown>{seg.note.note}</Markdown>
                              </div>
                            </div>
                          ) : (
                            <Trace
                              key="live"
                              steps={seg.steps}
                              live={currentLive.streaming}
                              startedAt={all[j - 1]?.note?.start ?? currentLive.startedAt}
                              answering={!!body}
                            />
                          ),
                        )
                      ) : (
                        current.traces?.[i] && <Trace steps={current.traces[i].trace ?? []} ms={current.traces[i].ms} live={false} />
                      )}
                      {body && <Markdown>{body}</Markdown>}
                      {body && !(last && currentLive?.streaming) && (
                        <div className="-ml-1.5 mt-1 flex items-center gap-1">
                          <CopyButton text={copyText} label="Copy response" className="text-slate-500 hover:bg-slate-100" />
                          {sources.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setSourcesOpen(sources)}
                              className="flex items-center gap-1.5 rounded-full px-2.5 py-1 text-sm text-slate-600 hover:bg-slate-100"
                            >
                              <DatasetIcon className="h-3.5 w-3.5" />
                              Sources · {sources.length}
                            </button>
                          )}
                        </div>
                      )}
                      {last && currentLive && (
                        <div className="text-sm text-slate-500" aria-live="polite">
                          {/* Only while the agent is NOT writing: once deltas flow the text is the
                              progress indicator, and `streaming` stays true for the whole run. */}
                          {/* The trace header carries progress; this line is only for stopping. */}
                          {currentLive.streaming && current.turn?.stopRequested && (
                            <div className="flex items-center gap-2">
                              <ThinkingOrb state="connecting" size={20} theme="light" />
                              Stopping…
                            </div>
                          )}
                          {/* Why the stream is quiet, or why observation stopped. */}
                          {currentLive.notice && <p className="mt-1 pl-7 text-xs text-slate-400">{currentLive.notice}</p>}
                        </div>
                      )}
                    </div>
                  );
                })}
                {/* Unresolved: the turn is blocked and stays visible across reloads. Rechecking is
                    safe; acknowledging forfeits the lost result and does NOT re-ask the question. */}
                {current.turn?.status === "unknown" && (
                  <div className="mb-8 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                    <p className="font-medium">The agent backend restarted and cannot say whether this finished.</p>
                    <p className="mt-1 text-amber-800">
                      This chat is blocked until it is settled, so the same question is never run twice. Recheck
                      first — the answer may still arrive.
                    </p>
                    <div className="mt-3 flex gap-3">
                      <button
                        onClick={() => recheck(currentId!)}
                        className="rounded-full bg-white px-3 py-1 font-medium ring-1 ring-amber-300 hover:bg-amber-100"
                      >
                        Recheck
                      </button>
                      <button
                        onClick={acknowledge}
                        className="rounded-full px-3 py-1 font-medium underline hover:text-amber-700"
                      >
                        Acknowledge as lost
                      </button>
                    </div>
                  </div>
                )}
                <div ref={bottom} />
              </div>
            </div>
            <div className="mx-auto w-full max-w-3xl px-3 pb-3 md:px-6 md:pb-4">{composer}</div>
          </>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center px-4 md:px-6">
            <h1 className="mb-8 text-center text-2xl font-semibold tracking-tight md:text-3xl">
              What do you want to know about <span className="text-brand">Singapore&apos;s data</span>?
            </h1>
            <div className="w-full max-w-3xl">{composer}</div>
          </div>
        )}
      </main>
      {sourcesOpen && <SourcesPanel sources={sourcesOpen} onClose={() => setSourcesOpen(null)} />}
    </div>
  );
}

// Split a live trace at each narration note: every segment but the last ends with its note.
function segments(items: TraceItem[]) {
  const out: { steps: TraceItem[]; note?: Note }[] = [{ steps: [] }];
  for (const i of items) {
    if (isNote(i)) {
      out.at(-1)!.note = i;
      out.push({ steps: [] });
    } else out.at(-1)!.steps.push(i);
  }
  return out;
}
