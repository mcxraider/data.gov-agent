// "8s", "1m 12s", "1h 3m" — the trace header's elapsed time.
export function formatMs(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}

// A single step's duration: tenths under ten seconds, since most tool calls are sub-second.
export const formatStep = (ms: number) => (ms < 10_000 ? `${(ms / 1000).toFixed(1)}s` : formatMs(ms));
