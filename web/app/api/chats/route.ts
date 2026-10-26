import { type Chat, currentUser, saveUser } from "../../users";

export async function GET() {
  const user = await currentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  return Response.json(user.chats);
}

// Upsert one conversation by id.
export async function PUT(req: Request) {
  const user = await currentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const { chat } = (await req.json()) as { chat: Chat };
  if (
    typeof chat?.id !== "string" ||
    chat.id.length > 64 ||
    typeof chat.title !== "string" ||
    !Array.isArray(chat.messages)
  ) {
    return new Response("Bad chat", { status: 400 });
  }
  const clean: Chat = {
    id: chat.id,
    title: chat.title.slice(0, 100),
    updated: Number(chat.updated) || Date.now(),
    messages: chat.messages.map((m) => ({
      role: m.role === "user" ? "user" : "assistant",
      content: String(m.content),
    })),
  };
  // ponytail: read-modify-write on the user's file; concurrent tabs can drop a turn. Fine for a prototype.
  await saveUser({ ...user, chats: [clean, ...user.chats.filter((c) => c.id !== clean.id)] });
  return new Response(null, { status: 204 });
}
