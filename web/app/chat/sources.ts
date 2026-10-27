// The ```sources block SOUL.md asks for: JSON Lines, one dataset per line. Parsed line by line so a
// block still streaming shows the sources finished so far, and one bad line costs one source.
export type Source = { id: string; name: string; agency?: string };

const ID = /^d_[0-9a-f]{32}$/;

export const datagovUrl = (id: string) => `https://data.gov.sg/datasets/${id}/view`;

export function parseSources(body: string): { sources: Source[]; text: string } {
  const seen = new Map<string, Source>();
  const kept: string[] = [];
  let inBlock = false;
  for (const line of body.split("\n")) {
    if (!inBlock && /^\s*```sources\s*$/.test(line)) {
      inBlock = true;
      continue;
    }
    if (inBlock && /^\s*```\s*$/.test(line)) {
      inBlock = false;
      continue;
    }
    if (!inBlock) {
      kept.push(line);
      continue;
    }
    try {
      const o = JSON.parse(line);
      if (typeof o?.id === "string" && ID.test(o.id) && typeof o.name === "string" && !seen.has(o.id))
        seen.set(o.id, { id: o.id, name: o.name, ...(typeof o.agency === "string" && { agency: o.agency }) });
    } catch {} // half-streamed or malformed line: skip it
  }
  return { sources: [...seen.values()], text: kept.join("\n").trimEnd() };
}
