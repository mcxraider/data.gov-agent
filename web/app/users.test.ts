// `DATA_DIR=$(mktemp -d) node --test app/users.test.ts` from web/ — or just `node --test`,
// which gets a temp dir from the setup below.
import assert from "node:assert";
import { mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { activeTurn } from "./turns.ts";

let dir: string;
let store: typeof import("./users.ts");

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "users-test-"));
  process.env.DATA_DIR = dir;
  store = await import("./users.ts"); // after DATA_DIR, which the module reads at import
});

after(() => {
  delete process.env.DATA_DIR;
});

const users = () => path.join(dir, "users");
const read = async (name: string) => JSON.parse(await readFile(path.join(users(), `${name}.json`), "utf8"));

test("an existing v1 user file still loads, and its chats are preserved", async () => {
  // Exactly the old shape: no version, no session, no turns.
  const legacy = {
    username: "old",
    displayName: "Old",
    role: "analyst",
    instructions: "be brief",
    chats: [{ id: "c0", title: "last year", messages: [{ role: "user", content: "hi" }], updated: 1 }],
  };
  await store.ensureUser("old"); // creates the dir
  await writeFile(path.join(users(), "old.json"), JSON.stringify(legacy));
  const user = await store.getUser("old");
  assert.equal(user!.displayName, "Old");
  assert.deepEqual(user!.chats[0].messages, [{ role: "user", content: "hi" }]);
  // No session id, so it is display-only: readable, not continuable.
  assert.equal(store.liveChat(user!.chats[0]), false);
});

test("interleaved profile and chat updates both survive", async () => {
  await store.ensureUser("race");
  // Both start from the same stale read; the serialized mutation must still keep both changes.
  await Promise.all([
    store.mutate("race", (u) => {
      u.role = "policy";
    }),
    store.mutate("race", (u) => {
      u.chats.unshift({ id: "c1", title: "new", messages: [], updated: 2, session: "app-1", turns: [] });
    }),
  ]);
  const saved = await read("race");
  assert.equal(saved.role, "policy");
  assert.equal(saved.chats.length, 1);
});

test("fifty concurrent appends lose none of them", async () => {
  await store.ensureUser("many");
  await Promise.all(
    Array.from({ length: 50 }, (_, i) =>
      store.mutate("many", (u) => {
        u.chats.push({ id: `c${i}`, title: String(i), messages: [], updated: i });
      }),
    ),
  );
  assert.equal((await read("many")).chats.length, 50);
});

test("a failed mutation does not stall the chain or write a partial file", async () => {
  await store.ensureUser("boom");
  await assert.rejects(
    store.mutate("boom", () => {
      throw new Error("nope");
    }),
  );
  await store.mutate("boom", (u) => {
    u.role = "after";
  });
  assert.equal((await read("boom")).role, "after");
});

test("the write is atomic: no temp file is left behind", async () => {
  await store.ensureUser("atomic");
  await store.mutate("atomic", (u) => {
    u.role = "x";
  });
  assert.deepEqual(
    (await readdir(users())).filter((f) => f.endsWith(".tmp")),
    [],
  );
});

test("a username outside the allowlist cannot address a file", async () => {
  assert.equal(await store.getUser("../etc/passwd"), null);
  assert.equal(await store.getUser("Nope"), null);
  await assert.rejects(store.mutate("../escape", () => {}));
});

test("activeTurn blocks only while an outcome is still owed", () => {
  const base = {
    requestId: "r",
    key: "k",
    payload: { input: "", session_id: "", instructions: "" },
    msgIndex: 1,
    created: 0,
  };
  const chat = (turn: object) => ({ id: "c", title: "t", messages: [], updated: 0, session: "s", turns: [turn] });
  assert.ok(activeTurn(chat({ ...base, admission: "admitting" }) as never));
  assert.ok(activeTurn(chat({ ...base, admission: "admitted", status: "running" }) as never));
  // `unknown` is unresolved, so it keeps blocking.
  assert.ok(activeTurn(chat({ ...base, admission: "admitted", status: "unknown" }) as never));
  assert.equal(activeTurn(chat({ ...base, admission: "admitted", status: "completed" }) as never), undefined);
  assert.equal(activeTurn(chat({ ...base, admission: "rejected" }) as never), undefined);
});

test("session cookie: round-trips, rejects forgeries, fails closed without a secret", () => {
  const prev = process.env.SESSION_SECRET;
  process.env.SESSION_SECRET = "x".repeat(32);
  try {
    const v = store.signSession("alice");
    assert.equal(store.verifySession(v), "alice");
    const sig = v.split(".")[1];
    assert.equal(store.verifySession("alice"), null); // the old unsigned cookie
    assert.equal(store.verifySession(`bob.${sig}`), null); // alice's signature on another name
    assert.equal(store.verifySession(`alice.${sig.slice(0, -1)}0`), null);
    assert.equal(store.verifySession(`.${sig}`), null);
    assert.equal(store.verifySession(undefined), null);
    process.env.SESSION_SECRET = "short";
    assert.equal(store.verifySession(v), null);
    assert.throws(() => store.signSession("alice"));
    delete process.env.SESSION_SECRET;
    assert.equal(store.verifySession(v), null);
  } finally {
    if (prev === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = prev;
  }
});
