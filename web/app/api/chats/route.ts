import { randomUUID } from "node:crypto";
import { currentUser } from "../../auth";
import { type Chat, mutate } from "../../users";
import { traceOf } from "../../turns";

// Display history + turn summaries. The browser renders from this, never from its own copy.
export async function GET() {
  const user = await currentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  return Response.json(
    user.chats.map((c) => ({
      id: c.id,
      title: c.title,
      messages: c.messages,
      updated: c.updated,
      live: !!c.session,
      // Only the current turn matters to the UI, and only as app-facing metadata: no run id,
      // no session id, no idempotency key leaves the server.
      turn: c.turns?.at(-1) && {
        requestId: c.turns.at(-1)!.requestId,
        admission: c.turns.at(-1)!.admission,
        status: c.turns.at(-1)!.status,
        stopRequested: c.turns.at(-1)!.stopRequested,
        notice: c.turns.at(-1)!.notice,
        created: c.turns.at(-1)!.created,
      },
      // Trace panel per assistant message, keyed by the message index the turn owns.
      traces: Object.fromEntries((c.turns ?? []).map((t) => [t.msgIndex, traceOf(t)])),
    })),
  );
}

// Create an owned live chat. The Hermes session id is allocated here and never accepted from the
// browser — a client-chosen session could address another user's conversation.
export async function POST(req: Request) {
  const user = await currentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const { title } = (await req.json().catch(() => ({}))) as { title?: string };
  const chat: Chat = {
    id: randomUUID(),
    title: String(title ?? "New chat").slice(0, 100) || "New chat",
    messages: [],
    updated: Date.now(),
    session: `app-${randomUUID()}`,
    turns: [],
  };
  await mutate(user.username, (u) => {
    u.chats.unshift(chat);
  });
  return Response.json({ id: chat.id, title: chat.title, messages: [], updated: chat.updated, live: true });
}

// Title only. Whole-chat PUTs are gone: browser messages must not overwrite execution state.
export async function PATCH(req: Request) {
  const user = await currentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const { id, title } = (await req.json().catch(() => ({}))) as { id?: string; title?: string };
  if (typeof id !== "string" || typeof title !== "string") return new Response("Bad request", { status: 400 });
  const ok = await mutate(user.username, (u) => {
    const chat = u.chats.find((c) => c.id === id);
    if (!chat) return false;
    chat.title = title.slice(0, 100) || chat.title;
    return true;
  });
  return new Response(null, { status: ok ? 204 : 404 });
}
