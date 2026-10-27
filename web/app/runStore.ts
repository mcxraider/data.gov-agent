// Server-only glue between the store and the Hermes adapter. Everything that both a route and
// the event stream need lives here, so status polling and terminal events share one code path.
import { randomUUID } from "node:crypto";
import { HermesError, type RunView, createRun, runStatus, stopRun } from "./hermes.ts";
import { type Chat, type TraceItem, type Turn, type User, liveChat, mutate } from "./users.ts";
import { activeTurn, applyView, isSettled, render } from "./turns.ts";

/** Preferences for the dispatch `instructions`. Subordinate to SOUL.md, which Hermes owns. */
export function userContext(user: User): string {
  const lines: string[] = [];
  if (user.role) lines.push(`Their role: ${user.role}.`);
  if (user.instructions) lines.push(`Their preferences: ${user.instructions}`);
  return lines.join("\n");
}

export type Admitted = { turn: Turn; status: number };

// Hermes retains a keyed admission for 24 hours after its last status update, so a stored key is
// only safely replayable inside that window. Shaded to 23 hours: the clock that matters is
// Hermes', and the cost of being early is one manual reconciliation instead of one double
// execution. `preflight.sh` reads the real figure off /v1/capabilities at startup.
const LEDGER_RETENTION_MS = 23 * 60 * 60 * 1000;

/**
 * Persist the user message and reserve the turn, then dispatch — in that order, so no model
 * execution can start before the app has a record of it.
 *
 * Re-submitting the same `requestId` recovers the existing turn with its original key and frozen
 * payload. A different message under the same requestId is a client bug, not a retry: 409.
 */
export async function admit(
  user: User,
  chatId: string,
  requestId: string,
  message: string,
): Promise<{ status: number; body: unknown }> {
  const now = Date.now();
  type Reserved = { turn: Turn; session: string } | { error: string; status: number };
  const reserved = await mutate<Reserved>(user.username, (u) => {
    const chat = u.chats.find((c) => c.id === chatId);
    if (!chat) return { error: "No such chat", status: 404 };
    if (!liveChat(chat)) return { error: "This is a saved transcript — start a new chat to ask a question.", status: 409 };
    const existing = chat.turns?.find((t) => t.requestId === requestId);
    if (existing) {
      if (existing.payload.input !== message) return { error: "requestId reused with different input", status: 409 };
      return { turn: existing, session: chat.session };
    }
    const blocking = activeTurn(chat);
    if (blocking) return { error: "This chat is still working on the previous question.", status: 409 };
    const turn: Turn = {
      requestId,
      key: `${chat.id}:${requestId}:${randomUUID()}`,
      // Frozen here: editing the profile mid-retry must not change the payload the key covers,
      // or Hermes answers 409 instead of replaying.
      payload: { input: message, session_id: chat.session, instructions: userContext(u) },
      msgIndex: chat.messages.length + 1,
      created: now,
      admission: "admitting",
    };
    chat.messages.push({ role: "user", content: message }, { role: "assistant", content: "" });
    (chat.turns ??= []).push(turn);
    chat.title = chat.title === "New chat" ? message.slice(0, 60) : chat.title;
    chat.updated = Date.now();
    return { turn, session: chat.session };
  });
  if ("error" in reserved) return { status: reserved.status, body: { error: reserved.error } };

  const turn = reserved.turn;
  // Outside the critical section: a Hermes call must never hold the user's file.
  if (turn.runId) return { status: 202, body: summary(turn) };
  // A resubmit of a turn that is already reserved but has no run (the acceptance response was
  // lost) is a recovery, not a new admission — `refresh` owns the retention check that keeps an
  // expired key from being replayed as fresh work.
  if (turn.created !== now) {
    const recovered = await refresh(user.username, chatId, turn);
    return { status: 202, body: { ...summary(recovered), ...(recovered.runId ? {} : { uncertain: true }) } };
  }
  try {
    const { runId } = await createRun(turn.key, turn.payload);
    // Saved before the browser hears about it, so a lost acceptance response is recoverable.
    const saved = await patch(user.username, chatId, requestId, (t) => {
      t.runId = runId;
      t.admission = "admitted";
      t.status ??= "queued";
    });
    return { status: 202, body: summary(saved ?? turn) };
  } catch (e) {
    const err = e as HermesError;
    if (err.refused) {
      // Hermes kept no reservation, so the turn is dead; the chat must not stay blocked.
      const saved = await patch(user.username, chatId, requestId, (t, chat) => {
        t.admission = "rejected";
        t.status = "failed";
        t.error = err.busy ? "The agent is busy. Try again in a moment." : err.message;
        chat.messages[t.msgIndex] = { role: "assistant", content: render(t) };
      });
      return { status: err.busy ? 429 : 502, body: { ...summary(saved ?? turn), error: saved?.error ?? err.message } };
    }
    // Uncertain: the run may be executing. Leave `admitting` with the stored key — /run recovers
    // it with an exact retry. Never mint a new key because a response was lost.
    return { status: 202, body: { ...summary(turn), uncertain: true } };
  }
}

const summary = (t: Turn) => ({
  requestId: t.requestId,
  admission: t.admission,
  status: t.status,
  stopRequested: t.stopRequested,
  notice: t.notice,
  created: t.created,
});
export type TurnSummary = ReturnType<typeof summary>;

/** Narrow mutation of one turn by request id. Returns the updated turn, or null if it vanished. */
export async function patch(
  username: string,
  chatId: string,
  requestId: string,
  fn: (turn: Turn, chat: Chat) => void,
): Promise<Turn | null> {
  return mutate(username, (u) => {
    const chat = u.chats.find((c) => c.id === chatId);
    const turn = chat?.turns?.find((t) => t.requestId === requestId);
    if (!chat || !turn) return null;
    fn(turn, chat);
    return turn;
  });
}

/** Save a Hermes view against the turn. The one reconciliation path: polling and events share it. */
export async function reconcile(username: string, chatId: string, requestId: string, v: RunView, trace?: TraceItem[]) {
  return mutate(username, (u) => {
    const chat = u.chats.find((c) => c.id === chatId);
    const turn = chat?.turns?.find((t) => t.requestId === requestId);
    if (!chat || !turn) return null;
    applyView(chat, turn, v, trace);
    return turn;
  });
}

/**
 * Bring one turn up to date: recover an uncertain admission with its exact stored key, then poll.
 * Safe to call on every read — it never submits a new question.
 */
export async function refresh(username: string, chatId: string, turn: Turn): Promise<Turn> {
  if (!turn.runId && turn.admission === "admitting") {
    // Only while the key is still in Hermes' ledger. Past its retention the key is forgotten, so
    // the "exact retry" would be a brand-new admission — and if the original run had in fact
    // completed, that runs the same analysis a second time. An outage this long is the operator's
    // to settle (see docs/runbook.md); the turn stays blocked and visible until then.
    if (Date.now() - turn.created > LEDGER_RETENTION_MS)
      return (
        (await patch(username, chatId, turn.requestId, (t) => {
          t.status = "unknown";
          t.error =
            "The agent backend was unreachable when this was submitted, and the window to find " +
            "out what happened has passed. Recheck, or acknowledge it as lost — it may have run.";
        })) ?? turn
      );
    try {
      const { runId } = await createRun(turn.key, turn.payload);
      const saved = await patch(username, chatId, turn.requestId, (t) => {
        t.runId = runId;
        t.admission = "admitted";
        t.status ??= "queued";
      });
      turn = saved ?? turn;
    } catch (e) {
      const err = e as HermesError;
      // Still uncertain (transport failure), or busy: the stored key stays valid for 24 hours,
      // so leave the turn blocked and visible and recover on the next read.
      if (!err.refused || err.busy) return turn;
      // 409 conflict means the key is ours but the payload differs — impossible with a frozen
      // payload — so any other refusal is a dead admission.
      return (
        (await patch(username, chatId, turn.requestId, (t) => {
          t.admission = "rejected";
          t.status = "failed";
          t.error = err.message;
        })) ?? turn
      );
    }
  }
  if (!turn.runId) return turn;
  try {
    const v = await runStatus(turn.runId);
    const fresh = (await reconcile(username, chatId, turn.requestId, v)) ?? turn;
    if ((v.status === "waiting_for_approval" || v.needsControl) && !isSettled(fresh)) {
      const marked = await patch(username, chatId, turn.requestId, (t) => {
        t.stopRequested = true;
        t.status = "stopping";
        t.notice = "The agent requested approval or clarification that this app cannot grant — stopping.";
      });
      await stopRun(turn.runId).catch(() => {});
      return marked ?? fresh;
    }
    return fresh;
  } catch (e) {
    // 404 after the one-hour retention is unresolved, not failed. Leave the turn as it is.
    void e;
    return turn;
  }
}

export { summary };
