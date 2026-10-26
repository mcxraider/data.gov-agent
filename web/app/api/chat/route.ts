import { readFile } from "node:fs/promises";
import path from "node:path";
import { currentUser } from "../../users";

// Mock agent. Swap for the Hermes gateway here: forward `messages`, translate its events to the ones below.
// Put the user's displayName / role / instructions into Hermes' system context so it answers them by name.
// Contract the chat page relies on: POST {messages: {role, content}[]} -> NDJSON stream, one event per line:
//   {"type":"thinking"}                 reasoning / anything that isn't a tool call
//   {"type":"tool","name":"<mcp tool>"} a tool call started (name = MCP tool name, e.g. run_pandas)
//   {"type":"tool","name":"...","done":true}   that tool finished; rail falls back to "Thinking…"
//   {"type":"status","kind":"<string>","text":"..."}  why the stream is quiet (provider
//                                       retry countdown, fallback switch, context compaction).
//                                       Sticky until the next text delta.
//   {"type":"text","delta":"..."}       answer markdown; clears the status
//   {"type":"error","message":"...","partial":true}  terminal failure. The page APPENDS this to
//                                       whatever text already streamed — a turn that exhausts
//                                       agent.max_turns sends its usable answer first.
// Dataset citations are links to /datasets/<id> (rendered as chips); charts are images at /api/charts/<file>.
//
// Wiring notes for the real gateway (hermes api_server, POST /v1/chat/completions, stream: true):
//   - delta.content -> text; delta.reasoning_content -> thinking
//   - event: hermes.tool.progress, payload {tool, toolCallId, status: "running"|"completed"} -> tool / tool+done.
//     Parallel-safe MCP tools run concurrently, so "completed" can arrive for a tool that isn't the latest.
//   - event: hermes.status, payload {kind, text} -> status (kind: lifecycle | warn | compacted, pass through)
//   - finish chunk with finish_reason != "stop" -> error; finish_reason "length" +
//     hermes.error_code "iteration_budget_exhausted" means the answer above it is USABLE.
//   - the SSE stream carries `: keepalive` comment lines every 10s while idle. Skip lines starting
//     with ":" before JSON.parse, or an idle tool call crashes the translator.
//   - tool names arrive namespaced (mcp__qmd__query). The chat page strips the prefix itself.

const REPLY = `HDB resale prices have **risen steadily since 2017**, with the sharpest climb after 2020.

Here's what the registration-date dataset shows, averaged across all flat types:

| Year | Median resale price | YoY |
|---|---:|---:|
| 2017 | $410,000 | — |
| 2019 | $400,000 | -1.2% |
| 2021 | $480,000 | +12.9% |
| 2023 | $555,000 | +6.7% |
| 2025 | $610,000 | +4.1% |

### What drives it
- **Supply lag** from BTO construction delays during 2020–2022.
- **Larger flats** (5-room, executive) grew faster than 3-room.
- **Mature estates** such as Queenstown and Bishan carry a persistent premium.

![Median HDB resale price by year](/api/chat?mock-chart)

Sources: [HDB · Resale flat prices from Jan-2017](/datasets/d_8b84c4ee58e3cfc0ece0d773c8ca6abc) [HDB · Resale flat prices 1990–1999](/datasets/d_ebc5ab87086db484f88045b47411ebc5)

*This is a mock reply — the Hermes agent isn't connected yet.*`;

// What the mock "does" before and during the answer: [event, ms to hold it].
// Tool names are namespaced as Hermes sends them, so the page's prefix-strip is exercised here.
const STEPS: [object, number][] = [
  [{ type: "thinking" }, 1000],
  [{ type: "tool", name: "mcp__qmd__query" }, 1200],
  // Parallel calls, as Hermes runs them: the query finishes after the schema read started, so its
  // `done` must leave "Reading the schema" on the rail.
  [{ type: "tool", name: "mcp__datagov__get_dataset_schema" }, 400],
  [{ type: "tool", name: "mcp__qmd__query", done: true }, 800],
  // A provider hiccup mid-run: the tool line stays, the notice appears under it.
  [{ type: "status", kind: "warn", text: "Provider temporarily unavailable — retrying in 15s (cycle 1/5)" }, 1800],
  [{ type: "tool", name: "mcp__datagov__load_dataset" }, 1500],
  [{ type: "thinking" }, 1000],
  [{ type: "tool", name: "mcp__datagov__run_pandas" }, 1200],
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function POST(req: Request) {
  const user = await currentUser();
  const enc = new TextEncoder();
  const reply = `Hi ${user?.displayName ?? "there"} — ${REPLY}`;
  const chunks = reply.match(/\S+\s*/g) ?? [];
  // Ask the mock to cut the answer short and fail, to see the error path: the real gateway does
  // this on finish_reason "length" / "error". Reads the message, since the page posts no params.
  const { messages } = (await req.json().catch(() => ({}))) as { messages?: { content?: string }[] };
  const failing = /\bfail\b/i.test(messages?.at(-1)?.content ?? "");
  // Mid-answer tool call, so the status shows up under streamed text too.
  const chartAt = chunks.findIndex((c) => c.startsWith("!["));
  const stream = new ReadableStream({
    async start(controller) {
      const send = (e: object) => controller.enqueue(enc.encode(JSON.stringify(e) + "\n"));
      for (const [e, ms] of STEPS) {
        send(e);
        await sleep(ms);
      }
      for (const [i, c] of chunks.entries()) {
        // Stop a third of the way in, so the error lands on top of real answer text.
        if (failing && i > chunks.length / 3) {
          send({ type: "error", message: "The agent ran out of turns before finishing.", partial: true });
          break;
        }
        if (i === chartAt) {
          send({ type: "tool", name: "mcp__datagov__make_chart" });
          await sleep(1200);
        }
        send({ type: "text", delta: c });
        await sleep(25);
      }
      controller.close();
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8" },
  });
}

// The mock's chart: the sample SVG, held back like a slow make_chart fetch so the chat's image loader shows.
// no-store, or the browser cache would skip the loader after the first view.
export async function GET() {
  await sleep(3000);
  const svg = await readFile(path.join(process.cwd(), "public/sample-chart.svg"));
  return new Response(svg, { headers: { "Content-Type": "image/svg+xml", "Cache-Control": "no-store" } });
}
