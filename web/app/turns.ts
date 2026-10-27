// Turn reconciliation and the app's own event contract. Pure functions with type-only imports, so
// `node --test` can drive this file without a filesystem, a gateway, or Next's runtime.
import type { Chat, RunStatus, Turn, User } from "./users.ts";
import { type Step, type TraceItem, isNote } from "./trace.ts";
import type { RunEvent, RunView } from "./hermes.ts";

/** Hermes' terminal run statuses. `unknown` is deliberately absent: it is unresolved, not over. */
export const TERMINAL: RunStatus[] = ["completed", "failed", "cancelled", "interrupted"];

// One per line of the NDJSON stream from /api/chats/<id>/events. The browser's whole contract.
export type AppEvent =
  | { type: "thinking" }
  | { type: "tool"; name: string; id?: string; done?: boolean; preview?: string; at?: number; error?: boolean }
  | { type: "status"; text: string } // why the stream is quiet; sticky until the next text
  | { type: "text"; delta: string; seq?: number }
  | { type: "recovering"; text: string } // replay gap / stream loss: stop trusting deltas
  // Authoritative snapshot. Replaces whatever streamed, and is already saved server-side.
  | { type: "final"; status: string; content: string; partial?: boolean; error?: string; trace?: TraceItem[]; ms?: number }
  // Observation failed; execution may well be fine. The browser keeps its text and re-polls.
  | { type: "detached"; message: string };

export const finalEvent = (turn: Turn): AppEvent & { type: "final" } => ({
  type: "final",
  status: turn.status ?? "unknown",
  content: render(turn), // what the browser displays, banner included
  ...(turn.partial ? { partial: true as const } : {}),
  ...(turn.error ? { error: turn.error } : {}),
  ...traceOf(turn),
});

/** The trace panel's data for a turn: its steps and how long it worked. Omits what it lacks. */
export const traceOf = (turn: Turn): { trace?: TraceItem[]; ms?: number } => ({
  ...(turn.trace?.length ? { trace: turn.trace } : {}),
  ...(turn.finished ? { ms: turn.finished - turn.created } : {}),
});

export const isSettled = (turn: Turn) => !!turn.status && TERMINAL.includes(turn.status);

/**
 * The display text for a turn: the answer, plus a banner when it did not finish cleanly.
 *
 * A turn that is still working renders as whatever text it has and nothing else — `queued`,
 * `running`, `stopping` and `waiting_for_approval` are lifecycle, not failure, and the live rail
 * is what shows them. Writing a failure banner for them would persist "something went wrong"
 * into the stored message, and a reload would then prefer that over the streaming text.
 */
export function render(turn: Turn): string {
  const body = turn.output ?? "";
  const status = turn.status ?? "unknown";
  if (status === "completed" && !turn.error) return body;
  if (!TERMINAL.includes(status as RunStatus) && status !== "unknown") return body;
  const note =
    status === "cancelled"
      ? "**Stopped.** Any work above is what the agent had finished."
      : status === "interrupted"
        ? "**Interrupted** — the agent backend restarted mid-answer."
        : status === "unknown"
          ? "**Outcome unknown** — the backend restarted and cannot say whether this finished. Recheck before asking again."
          : `**Something went wrong:** ${turn.error ?? "the agent did not finish."}`;
  // Appended, never substituted: a budget-exhausted turn's partial answer is still useful.
  return body ? `${body}\n\n${note}` : note;
}

/**
 * Fold a Hermes view into the stored turn and its assistant message. Idempotent: status polling
 * and the terminal event both land here and must converge on one assistant message.
 *
 * Never downgrades. A later projection that omits `error`/`partial` (canonical polling does) must
 * not erase what a terminal event already told us.
 */
export function applyView(chat: Chat, turn: Turn, v: RunView, trace?: TraceItem[]): void {
  const wasTerminal = !!turn.status && TERMINAL.includes(turn.status);
  if (trace && trace.length > (turn.trace?.length ?? 0)) turn.trace = trace;
  if (TERMINAL.includes(v.status)) turn.finished ??= Date.now();
  // A terminal status is final. Hermes retains it for an hour, then forgets; a later `unknown`
  // from an expired lookup must not unsettle a run we already saw finish.
  if (!wasTerminal) turn.status = v.status;
  if (v.output) turn.output = v.output;
  if (v.error) turn.error = v.error;
  if (v.partial) turn.partial = true;
  // The resolution identity is only meaningful while the run is unknown; drop it otherwise so a
  // stale generation can never be submitted.
  if (v.status === "unknown" && !wasTerminal) {
    turn.admissionId = v.admissionId;
    turn.generation = v.generation;
  } else {
    delete turn.admissionId;
    delete turn.generation;
  }
  turn.admission = "admitted";
  // Upsert, by index: the message slot was reserved when the turn was.
  chat.messages[turn.msgIndex] = { role: "assistant", content: render(turn) };
  chat.updated = Date.now();
}

/** Translate one Hermes run event into app events (zero, one, or two of them). */
export function translate(e: RunEvent): AppEvent[] {
  const name = e.event;
  if (name === "message.delta") return [{ type: "text", delta: String(e.delta ?? ""), seq: e.seq }];
  if (name === "message.interim")
    // `already_streamed` text already arrived as message.delta; repeating it would duplicate it.
    return e.already_streamed ? [] : [{ type: "text", delta: String(e.text ?? ""), seq: e.seq }];
  if (name === "tool.started" || name === "tool.completed")
    return [
      {
        type: "tool",
        name: String(e.tool ?? ""),
        id: str(e.tool_call_id),
        ...(name === "tool.completed" ? { done: true } : {}),
        ...(str(e.preview) ? { preview: str(e.preview) } : {}),
        ...(typeof e.timestamp === "number" ? { at: Math.round(e.timestamp * 1000) } : {}),
        ...(e.error === true ? { error: true } : {}),
      },
    ];
  if (name === "reasoning.available" || name === "run.started") return [{ type: "thinking" }];
  if (name === "subagent.start") return [{ type: "status", text: "Delegating to a subagent…" }];
  if (name === "run.queued") return [{ type: "status", text: "Waiting for a free execution slot…" }];
  if (name === "replay.truncated")
    // The beginning of the answer is gone from the buffer; the final snapshot is the only truth.
    return [{ type: "recovering", text: "Reconnected mid-answer — waiting for the final version." }];
  if (name === "approval.request" || name === "clarification.request")
    // Stage 6 policy: no silent waiting, no broad auto-approval. The route stops the run.
    return [{ type: "status", text: "The agent asked for approval, which this app cannot grant — stopping." }];
  return []; // run.completed / run.failed / … are handled by the route, which must save first
}

const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);

const TERMINAL_EVENTS = TERMINAL.map((s) => `run.${s}`);

/**
 * Hermes run events -> app events, with the server-side save wedged in front of the authoritative
 * snapshot. Stream EOF alone never establishes success: without a terminal event the caller must
 * reconcile by polling, which is why this yields nothing at the end.
 *
 * Deduplicated by `seq`, so a reconnect that replays retained events cannot double a delta.
 */
export async function* translateStream(
  events: AsyncIterable<RunEvent>,
  io: { save: (v: RunView, trace: TraceItem[]) => Promise<Turn | null>; stop: () => Promise<void> },
): AsyncGenerator<AppEvent> {
  let seen = -1;
  const steps: TraceItem[] = []; // the observer replays from the start, so this is the whole trace
  let pending = ""; // text since the last tool call: narration if a tool follows, else the answer
  for await (const e of events) {
    if (typeof e.seq === "number") {
      if (e.seq <= seen) continue;
      seen = e.seq;
    }
    if (TERMINAL_EVENTS.includes(e.event)) {
      const v: RunView = {
        status: e.event.slice(4) as RunView["status"],
        ...(str(e.output) ? { output: str(e.output) } : {}),
        ...(str(e.error) ? { error: str(e.error) } : {}),
        ...(e.partial === true ? { partial: true } : {}),
      };
      let turn: Turn | null;
      try {
        turn = await io.save(v, steps);
      } catch (err) {
        // The run really did finish; we just could not record it. Say so instead of presenting
        // an answer the next reload would not have.
        yield { type: "detached", message: `Could not save the result: ${(err as Error).message}` };
        return;
      }
      if (turn) yield finalEvent(turn);
      return;
    }
    if (e.event === "approval.request" || e.event === "clarification.request") {
      yield* translate(e);
      await io.stop().catch(() => {});
      continue;
    }
    for (const a of translate(e)) {
      if (a.type === "text") pending += a.delta;
      if (a.type === "tool" && !a.done) {
        const note = pending.trim();
        if (note) steps.push({ id: `note-${e.seq ?? steps.length}`, note, start: a.at ?? Date.now() });
        pending = "";
      }
      if (a.type === "tool") record(steps, a);
      yield a;
    }
  }
}

function record(steps: TraceItem[], a: AppEvent & { type: "tool" }) {
  const id = a.id ?? a.name;
  const at = a.at ?? Date.now();
  const step = steps.find((s): s is Step => !isNote(s) && s.id === id && s.end === undefined);
  if (!a.done) steps.push({ id, tool: a.name, start: at, ...(a.preview ? { preview: a.preview } : {}) });
  else if (step) {
    step.end = at;
    if (a.error) step.error = true;
  }
}

/** The turn still owed an outcome, if any. Blocks a second submission in the same chat. */
export function activeTurn(chat: Chat): Turn | undefined {
  const turn = chat.turns?.at(-1);
  if (!turn || turn.admission === "rejected") return undefined;
  return isSettled(turn) ? undefined : turn;
}

/** Find a chat the authenticated user owns. Ownership is user-file membership. */
export const findChat = (user: User, chatId: string) => user.chats.find((c) => c.id === chatId);

export const findTurn = (chat: Chat, requestId: string) =>
  chat.turns?.find((t) => t.requestId === requestId);
