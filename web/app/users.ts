// Server-only: one JSON file per user under DATA_DIR/users. Profile + chat history live together.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

export type Msg = { role: "user" | "assistant"; content: string };

// App admission state, deliberately separate from Hermes' own execution status. An HTTP timeout
// leaves a turn `admitting` with no runId — uncertain, not failed.
export type Admission = "admitting" | "admitted" | "rejected";

// Hermes run statuses, plus `unknown` (not terminal: it blocks the chat until acknowledged).
export type RunStatus =
  | "queued"
  | "running"
  | "waiting_for_approval"
  | "stopping"
  | "completed"
  | "failed"
  | "cancelled"
  | "interrupted"
  | "unknown";

// One tool call the agent made, for the trace panel. Epoch ms, from Hermes' event timestamps.
export type Step = { id: string; tool: string; preview?: string; start: number; end?: number; error?: boolean };

export type Turn = {
  requestId: string; // app-authored, one per intended user turn
  key: string; // Idempotency-Key; server-authored, reused verbatim on every retry
  payload: { input: string; session_id: string; instructions: string }; // frozen at reserve time
  msgIndex: number; // the assistant message this turn owns, so reconciliation upserts
  created: number;
  admission: Admission;
  runId?: string;
  status?: RunStatus;
  output?: string; // authoritative final (or partial) markdown
  error?: string;
  partial?: boolean;
  trace?: Step[];
  finished?: number; // first time the turn was seen terminal; "Worked for" = finished - created
  stopRequested?: boolean;
  notice?: string;
  // Only set while the run is `unknown`: the exact identity `resolve-unknown` demands. Stored so
  // an operator acknowledgement uses the pair Hermes last published, never one a browser supplied.
  admissionId?: string;
  generation?: number;
};

export type Chat = {
  id: string;
  title: string;
  messages: Msg[];
  updated: number;
  // Hermes API session id. Absent = a legacy display-only chat: its tool transcript was never in
  // Hermes, so it can be read but not continued.
  session?: string;
  turns?: Turn[];
};

export type User = {
  version?: number;
  username: string;
  displayName: string;
  role: string;
  instructions: string;
  chats: Chat[];
};

// The username is the filename, so this regex is the path-traversal guard.
export const USERNAME = /^[a-z0-9_-]{1,32}$/;
export const ID = /^[A-Za-z0-9_-]{1,64}$/;
export const COOKIE = "user";
export const MAX_MESSAGE = 8000;
const VERSION = 2;
const DIR = path.join(process.env.DATA_DIR ?? "./data", "users");

const file = (username: string) => path.join(DIR, `${username}.json`);

export async function getUser(username: string): Promise<User | null> {
  if (!USERNAME.test(username)) return null;
  try {
    return JSON.parse(await readFile(file(username), "utf8"));
  } catch {
    return null;
  }
}

let tmpSeq = 0;
async function write(user: User) {
  if (!USERNAME.test(user.username)) throw new Error("bad username");
  await mkdir(DIR, { recursive: true });
  const target = file(user.username);
  // Same directory, so the rename is atomic: a crash leaves the whole old file or the whole new one.
  const tmp = `${target}.${process.pid}.${tmpSeq++}.tmp`;
  await writeFile(tmp, JSON.stringify({ ...user, version: VERSION }, null, 2));
  await rename(tmp, target);
}

// The only write path. Reads the file *inside* the critical section, so two callers that both
// started from a stale object cannot drop each other's change.
//
// ponytail: process-local chain. One web process only — multiple replicas need transactional
// storage before this is safe (Stage 9).
const chains = new Map<string, Promise<unknown>>();
export function mutate<T>(username: string, fn: (user: User) => T | Promise<T>): Promise<T> {
  const run = (chains.get(username) ?? Promise.resolve()).then(async () => {
    const user = await getUser(username);
    if (!user) throw new Error(`no such user: ${username}`);
    const out = await fn(user); // fn mutates `user` in place
    await write(user);
    return out;
  });
  // Swallowed only for the chain's own sake; the caller still sees the rejection.
  chains.set(
    username,
    run.catch(() => {}),
  );
  return run;
}

export async function ensureUser(username: string) {
  if (await getUser(username)) return;
  await write({ version: VERSION, username, displayName: username, role: "", instructions: "", chats: [] });
}

export const liveChat = (chat: Chat | undefined): chat is Chat & { session: string } => !!chat?.session;
