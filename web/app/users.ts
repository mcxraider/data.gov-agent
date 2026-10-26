// Server-only: one JSON file per user under DATA_DIR/users. Profile + chat history live together.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { cookies } from "next/headers";

export type Msg = { role: "user" | "assistant"; content: string };
export type Chat = { id: string; title: string; messages: Msg[]; updated: number };
export type User = {
  username: string;
  displayName: string;
  role: string;
  instructions: string;
  chats: Chat[];
};

// The username is the filename, so this regex is the path-traversal guard.
export const USERNAME = /^[a-z0-9_-]{1,32}$/;
export const COOKIE = "user";
const DIR = path.join(process.env.DATA_DIR ?? "./data", "users");

export async function getUser(username: string): Promise<User | null> {
  if (!USERNAME.test(username)) return null;
  try {
    return JSON.parse(await readFile(path.join(DIR, `${username}.json`), "utf8"));
  } catch {
    return null;
  }
}

export async function saveUser(user: User) {
  if (!USERNAME.test(user.username)) throw new Error("bad username");
  await mkdir(DIR, { recursive: true });
  await writeFile(path.join(DIR, `${user.username}.json`), JSON.stringify(user, null, 2));
}

// ponytail: unsigned username cookie. The password is shared, so anyone can already log in as
// anyone; sign/encrypt the session when real auth arrives.
export async function currentUser() {
  const name = (await cookies()).get(COOKIE)?.value;
  return name ? getUser(name) : null;
}
