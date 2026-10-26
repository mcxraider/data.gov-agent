// Acknowledge an `unknown` outcome so the Hermes session FIFO is released and the chat unblocks.
//
// Explicit operator action only. Hermes cannot say whether the lost turn ran, so resolving is a
// judgement that its result is forfeit — and it deliberately does NOT resubmit the question.
import { currentUser } from "../../../../auth";
import { ID } from "../../../../users";
import { resolveUnknown } from "../../../../hermes";
import { patch, refresh, summary } from "../../../../runStore";
import { activeTurn, render } from "../../../../turns";

export async function POST(_: Request, { params }: { params: Promise<{ chatId: string }> }) {
  const user = await currentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const { chatId } = await params;
  if (!ID.test(chatId)) return new Response("Bad chatId", { status: 400 });
  const chat = user.chats.find((c) => c.id === chatId);
  if (!chat) return new Response("Not found", { status: 404 });
  const turn = activeTurn(chat);
  if (!turn?.runId) return Response.json({ error: "Nothing to resolve" }, { status: 409 });

  // Re-poll first: the identity must be the pair Hermes published most recently, or it answers
  // 409 stale_generation. This also catches a run that resolved itself in the meantime.
  const fresh = await refresh(user.username, chatId, turn);
  if (fresh.status !== "unknown")
    return Response.json({ turn: summary(fresh), content: render(fresh) });
  if (!fresh.admissionId || fresh.generation === undefined)
    // The backend does not advertise run_unknown_resolution, or this is a pre-canonical
    // admission with no recoverable owner. Operator reconciliation is the documented path.
    return Response.json(
      { error: "This backend cannot resolve an unknown run. See the runbook: the chat stays blocked." },
      { status: 409 },
    );
  try {
    await resolveUnknown(fresh.runId!, fresh.admissionId, fresh.generation);
  } catch (e) {
    return Response.json({ error: (e as Error).message, turn: summary(fresh) }, { status: 502 });
  }
  // Hermes' receipt is `interrupted`. Record that, and leave the question unasked.
  const done = await patch(user.username, chatId, fresh.requestId, (t, c) => {
    t.status = "interrupted";
    t.error = "Acknowledged as lost after a backend restart; the question was not re-asked.";
    c.messages[t.msgIndex] = { role: "assistant", content: render({ ...t }) };
  });
  return Response.json({ turn: summary(done ?? fresh), content: render(done ?? fresh) });
}
