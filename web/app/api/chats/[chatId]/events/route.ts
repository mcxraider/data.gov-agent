// Observe the owned turn. Hermes speaks SSE; this route speaks NDJSON (one AppEvent per line),
// which is what the chat page has always parsed. See app/turns.ts for the event contract.
import { currentUser } from "../../../../auth";
import { ID } from "../../../../users";
import { HermesError, observe, stopRun } from "../../../../hermes";
import { patch, reconcile, refresh, summary } from "../../../../runStore";
import { type AppEvent, finalEvent, isSettled, translateStream } from "../../../../turns";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ chatId: string }> }) {
  const user = await currentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const { chatId } = await params;
  if (!ID.test(chatId)) return new Response("Bad chatId", { status: 400 });
  const chat = user.chats.find((c) => c.id === chatId);
  if (!chat) return new Response("Not found", { status: 404 });
  const url = new URL(req.url);
  const requestId = url.searchParams.get("requestId");
  let turn = chat.turns?.at(-1);
  // A stale tab must not observe a newer turn as if it were its own.
  if (!turn || (requestId && turn.requestId !== requestId)) return new Response("No such turn", { status: 409 });

  // Recover an uncertain admission before observing, so a lost acceptance still reaches a run.
  turn = await refresh(user.username, chatId, turn);
  const owned = turn;
  // Nothing to observe: already over, a rejected admission, or `unknown` — whose event transport
  // is long gone with the gateway that was serving it. One final frame, no upstream connection.
  // `unknown` is reported as-is, so the browser shows its banner instead of a dead stream.
  if (!owned.runId || isSettled(owned) || owned.status === "unknown") return ndjson([finalEvent(owned)]);

  const lastSeq = Number(url.searchParams.get("lastSeq"));
  const abort = new AbortController();
  // The browser going away detaches the observer; the run keeps executing.
  req.signal.addEventListener("abort", () => abort.abort());

  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (e: AppEvent | Record<string, unknown>) => controller.enqueue(enc.encode(JSON.stringify(e) + "\n"));
      try {
        const translated = translateStream(observe(owned.runId!, Number.isFinite(lastSeq) ? lastSeq : undefined, abort.signal), {
          save: (v, steps) => reconcile(user.username, chatId, owned.requestId, v, steps),
          stop: async () => {
            await patch(user.username, chatId, owned.requestId, (t) => {
              t.stopRequested = true;
              t.status = "stopping";
            });
            await stopRun(owned.runId!);
          },
        });
        for await (const e of translated) send(e);
        // Stream ended without a terminal event (buffer swept, slow-subscriber drop, restart):
        // poll, which is authoritative, and emit whatever that settles on.
        const fresh = await refresh(user.username, chatId, owned);
        send(
          isSettled(fresh)
            ? finalEvent(fresh)
            : { type: "detached", message: "Lost the progress stream — the agent is still working.", turn: summary(fresh) },
        );
      } catch (e) {
        const err = e as HermesError;
        if (!abort.signal.aborted)
          send({ type: "detached", message: err instanceof HermesError ? err.message : String(err) });
      } finally {
        abort.abort();
        controller.close();
      }
    },
    cancel: () => abort.abort(),
  });
  return new Response(stream, { headers: HEADERS });
}

const HEADERS = {
  "Content-Type": "application/x-ndjson; charset=utf-8",
  "Cache-Control": "no-store, no-transform",
  "X-Accel-Buffering": "no", // a buffering proxy would hold progress until the answer was done
};

const ndjson = (events: object[]) =>
  new Response(events.map((e) => JSON.stringify(e) + "\n").join(""), { headers: HEADERS });
