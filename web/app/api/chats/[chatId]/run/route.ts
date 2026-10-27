// Read + reconcile the chat's current turn. Called on reopen, and whenever the browser needs to
// re-establish truth after a transport error. Recovers an uncertain admission; never re-asks.
import { currentUser } from "../../../../auth";
import { ID } from "../../../../users";
import { refresh, summary } from "../../../../runStore";
import { render, traceOf } from "../../../../turns";

export async function GET(_: Request, { params }: { params: Promise<{ chatId: string }> }) {
  const user = await currentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const { chatId } = await params;
  if (!ID.test(chatId)) return new Response("Bad chatId", { status: 400 });
  const chat = user.chats.find((c) => c.id === chatId);
  if (!chat) return new Response("Not found", { status: 404 });
  const turn = chat.turns?.at(-1);
  if (!turn) return Response.json({ turn: null });
  const fresh = await refresh(user.username, chatId, turn);
  return Response.json({ turn: summary(fresh), content: render(fresh), ...traceOf(fresh) });
}
