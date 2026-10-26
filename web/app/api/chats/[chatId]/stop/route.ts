// Explicit Stop for the owned current turn. Hermes acknowledges immediately; the turn stays
// `stopping` until a terminal status actually arrives — blocking MCP work can outlive the request.
import { currentUser } from "../../../../auth";
import { ID } from "../../../../users";
import { activeTurn } from "../../../../turns";
import { stopRun } from "../../../../hermes";
import { patch, summary } from "../../../../runStore";

export async function POST(req: Request, { params }: { params: Promise<{ chatId: string }> }) {
  const user = await currentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const { chatId } = await params;
  if (!ID.test(chatId)) return new Response("Bad chatId", { status: 400 });
  const chat = user.chats.find((c) => c.id === chatId);
  if (!chat) return new Response("Not found", { status: 404 });
  const turn = activeTurn(chat);
  if (!turn?.runId) return Response.json({ error: "Nothing to stop" }, { status: 409 });
  // A stale tab must not stop a newer turn.
  const { requestId } = (await req.json().catch(() => ({}))) as { requestId?: string };
  if (requestId && requestId !== turn.requestId) return Response.json({ error: "Stale turn" }, { status: 409 });
  const marked = await patch(user.username, chatId, turn.requestId, (t) => {
    t.stopRequested = true;
    t.status = "stopping";
  });
  try {
    await stopRun(turn.runId);
  } catch {
    // The intent is recorded either way; /run reconciles the real outcome.
    return Response.json({ ...summary(marked ?? turn), stopFailed: true }, { status: 202 });
  }
  return Response.json(summary(marked ?? turn), { status: 202 });
}
