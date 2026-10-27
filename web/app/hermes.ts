// Server-only: the single place that talks HTTP to the Hermes gateway. It owns the bearer key,
// the base URL and error normalization. Routes own app auth; nothing here trusts client input.
import type { RunStatus } from "./users.ts";
import { frames } from "./sse.ts";

const URL_BASE = () => process.env.HERMES_API_URL ?? "http://hermes-api:8642";
const KEY = () => process.env.HERMES_API_KEY ?? "";

export type Dispatch = { input: string; session_id: string; instructions: string };

/** Hermes' own run projection, narrowed to what the app stores. */
export type RunView = {
  needsControl?: boolean;
  status: RunStatus;
  output?: string;
  error?: string;
  partial?: boolean;
  // Only present on an `unknown` run, and only from the canonical authority. These are the exact
  // identity `resolve-unknown` demands; they are never accepted from a browser.
  admissionId?: string;
  generation?: number;
};

export class HermesError extends Error {
  // Plain fields, not constructor parameter properties: Node's type-stripping (`node --test`)
  // rejects those, and this module is imported by the store tests.
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
  /**
   * Hermes answered, and its answer means no run was admitted ("a run the gateway could not
   * admit keeps no reservation"). The turn is dead either way, so the chat must not stay blocked.
   * 429/503 are busy/draining, which is worth retrying later; a 4xx is not.
   */
  get refused() {
    return (this.status >= 400 && this.status < 500 && this.status !== 408) || this.status === 503;
  }

  /** Busy rather than wrong: the same payload may well be admitted a moment later. */
  get busy() {
    return this.status === 429 || this.status === 503;
  }
}

async function call(path: string, init: RequestInit & { timeout?: number } = {}) {
  const { timeout = 30_000, ...rest } = init;
  let res: Response;
  try {
    res = await fetch(URL_BASE() + path, {
      ...rest,
      headers: { Authorization: `Bearer ${KEY()}`, "Content-Type": "application/json", ...rest.headers },
      signal: AbortSignal.timeout(timeout),
      cache: "no-store",
    });
  } catch (e) {
    // Transport failure: uncertain, NOT a rejection. 0 never satisfies `definitive`.
    throw new HermesError(0, "unreachable", `Hermes unreachable: ${(e as Error).message}`);
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    let code = String(res.status);
    try {
      code = JSON.parse(body)?.error?.code ?? code;
    } catch {
      /* non-JSON error body; the status is the code */
    }
    throw new HermesError(res.status, code, `Hermes ${res.status} (${code})`);
  }
  return res;
}

/** POST /v1/runs. The key makes this safely retryable: an identical retry replays the original. */
export async function createRun(key: string, payload: Dispatch): Promise<{ runId: string; replayed: boolean }> {
  const res = await call("/v1/runs", {
    method: "POST",
    headers: { "Idempotency-Key": key },
    body: JSON.stringify(payload),
  });
  const json = await res.json();
  return { runId: String(json.run_id), replayed: res.headers.get("Idempotency-Replayed") === "true" };
}

/** GET /v1/runs/<id>. Only fields actually present are returned — status polling omits some. */
export async function runStatus(runId: string): Promise<RunView> {
  const json = await (await call(`/v1/runs/${encodeURIComponent(runId)}`)).json();
  return view(json);
}

export function view(json: Record<string, unknown>): RunView {
  const out: RunView = { status: String(json.status ?? "unknown") as RunStatus };
  if (json.last_event === "clarification.request" || json.last_event === "approval.request") out.needsControl = true;
  if (Array.isArray(json.pending_controls) && json.pending_controls.some(
    c => c && ["approval", "clarify", "clarification"].includes(c.kind),
  )) out.needsControl = true;
  if (typeof json.output === "string" && json.output) out.output = json.output;
  if (typeof json.error === "string" && json.error) out.error = json.error;
  if (json.partial === true) out.partial = true;
  if (typeof json.admission_id === "string") out.admissionId = json.admission_id;
  if (typeof json.execution_generation === "number") out.generation = json.execution_generation;
  return out;
}

/**
 * POST /v1/runs/<id>/resolve-unknown — acknowledge that a lost execution will not finish, so the
 * session FIFO is released. Only ever called on an explicit operator action: Hermes cannot say
 * whether the turn ran, so resolving it automatically could discard a completed analysis.
 *
 * The identity must be the exact pair read from the run's current status, or Hermes answers 409.
 */
export async function resolveUnknown(runId: string, admissionId: string, generation: number) {
  await call(`/v1/runs/${encodeURIComponent(runId)}/resolve-unknown`, {
    method: "POST",
    body: JSON.stringify({ admission_id: admissionId, execution_generation: generation }),
  });
}

export async function stopRun(runId: string) {
  await call(`/v1/runs/${encodeURIComponent(runId)}/stop`, { method: "POST" });
}

/** The event names this app acts on; everything else is ignored. */
export type RunEvent = { event: string; seq?: number } & Record<string, unknown>;

/**
 * GET /v1/runs/<id>/events as parsed JSON payloads. No timeout: a healthy observation stream is
 * quiet for minutes during a slow tool call (Hermes sends `: keepalive`, which `frames` drops).
 * `signal` aborting releases the upstream observer; the run keeps executing.
 *
 * `lastSeq` is deliberately optional and the app never passes it: attaching without a cursor
 * replays everything still retained, which is the only way a reload can rebuild the START of an
 * answer. A cursor resumes mid-answer and silently loses the prefix. It stays here because
 * reattaching to a run with more than 1,000 retained events needs it (`replay.truncated` then
 * tells the client its text is incomplete).
 */
export async function* observe(runId: string, lastSeq: number | undefined, signal: AbortSignal) {
  const res = await fetch(`${URL_BASE()}/v1/runs/${encodeURIComponent(runId)}/events`, {
    headers: {
      Authorization: `Bearer ${KEY()}`,
      Accept: "text/event-stream",
      ...(lastSeq !== undefined && lastSeq >= 0 ? { "Last-Event-ID": String(lastSeq) } : {}),
    },
    signal,
    cache: "no-store",
  });
  if (!res.ok || !res.body) throw new HermesError(res.status, "events", `Hermes events ${res.status}`);
  for await (const frame of frames(res.body)) {
    let payload: RunEvent;
    try {
      payload = JSON.parse(frame.data);
    } catch {
      continue; // a malformed frame is not worth killing a live observation over
    }
    if (typeof payload?.event !== "string") continue;
    // Hermes stamps `seq` into the payload and mirrors it as the SSE id; prefer the payload.
    const seq = typeof payload.seq === "number" ? payload.seq : Number(frame.id);
    yield { ...payload, seq: Number.isFinite(seq) ? seq : undefined };
  }
}
