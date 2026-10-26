// SSE frame parser for Hermes' /v1/runs/<id>/events. Server-only, but kept free of node APIs so
// `node --test` can drive it with a plain ReadableStream.
//
// Hermes' writer (gateway/platforms/api_server.py:_sse_frame) emits `id: <seq>` then
// `data: <json>`, plus bare `: open` / `: keepalive` / `: stream closed` comment lines. The event
// NAME is inside the JSON (`event` field), not an `event:` line — so this returns the parsed data
// and the SSE id, and the caller reads the name off the payload.
export type Frame = { id?: string; data: string };

const MAX_FRAME = 1 << 20; // a frame this big is a broken stream, not a long answer

/** Split a byte stream into SSE frames. Tolerates CRLF, comments, and multiple `data:` lines. */
export async function* frames(body: ReadableStream<Uint8Array>): AsyncGenerator<Frame> {
  const reader = body.getReader();
  // `stream: true` keeps a UTF-8 character split across two chunks intact.
  const dec = new TextDecoder("utf-8");
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    if (buf.length > MAX_FRAME) throw new Error("SSE frame exceeded 1 MiB");
    // A frame ends at a blank line. \r\n\r\n must be checked before \n\n would split it wrongly.
    for (;;) {
      const m = /\r\n\r\n|\n\n|\r\r/.exec(buf);
      if (!m) break;
      const raw = buf.slice(0, m.index);
      buf = buf.slice(m.index + m[0].length);
      const frame = parseFrame(raw);
      if (frame) yield frame;
    }
  }
  const tail = parseFrame(buf.trim()); // EOF without a trailing blank line
  if (tail) yield tail;
}

function parseFrame(raw: string): Frame | null {
  let id: string | undefined;
  const data: string[] = [];
  for (const line of raw.split(/\r\n|\n|\r/)) {
    if (!line || line.startsWith(":")) continue; // comment: `: keepalive`
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    // One optional space after the colon is part of the SSE framing, not the value.
    const value = colon === -1 ? "" : line.slice(colon + 1).replace(/^ /, "");
    if (field === "data") data.push(value);
    else if (field === "id") id = value;
  }
  return data.length ? { id, data: data.join("\n") } : null;
}
