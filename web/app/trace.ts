// The trace panel's data. Pure, so both the server and the browser bundle can import it — users.ts
// pulls in node:fs and must stay out of client components.

// One tool call the agent made. Epoch ms, from Hermes' event timestamps.
export type Step = { id: string; tool: string; preview?: string; start: number; end?: number; error?: boolean };
// Text the agent wrote and then went back to tools ("I'll compare the 12 months…"). Hermes' final
// output drops it, so the trace is the only place it survives.
export type Note = { id: string; note: string; start: number };
export type TraceItem = Step | Note;
export const isNote = (i: TraceItem): i is Note => "note" in i;
