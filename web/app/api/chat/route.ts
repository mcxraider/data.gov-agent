// Admit one turn. Returns 202 and app-facing turn identity; the answer arrives on
// /api/chats/<chatId>/events. No model execution starts before the turn is stored.
import { currentUser } from "../../auth";
import { ID, MAX_MESSAGE } from "../../users";
import { admit } from "../../runStore";

export async function POST(req: Request) {
  const user = await currentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const body = (await req.json().catch(() => ({}))) as {
    chatId?: unknown;
    requestId?: unknown;
    message?: unknown;
  };
  const { chatId, requestId, message } = body;
  if (typeof chatId !== "string" || !ID.test(chatId)) return bad("Bad chatId");
  if (typeof requestId !== "string" || !ID.test(requestId)) return bad("Bad requestId");
  if (typeof message !== "string" || !message.trim()) return bad("Empty message");
  if (message.length > MAX_MESSAGE) return bad(`Message over ${MAX_MESSAGE} characters`);

  const { status, body: out } = await admit(user, chatId, requestId, message);
  return Response.json(out, { status });
}

const bad = (msg: string) => Response.json({ error: msg }, { status: 400 });
