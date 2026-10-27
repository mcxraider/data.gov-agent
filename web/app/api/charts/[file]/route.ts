import { readFile } from "node:fs/promises";
import path from "node:path";
import { currentUser } from "../../../auth";

// make_chart writes <12 hex>.png into data/charts; anything else is rejected (no path traversal).
export async function GET(_: Request, { params }: { params: Promise<{ file: string }> }) {
  // The middleware only checks a cookie exists; this checks it is signed.
  if (!(await currentUser())) return new Response("Unauthorized", { status: 401 });
  const { file } = await params;
  if (!/^[a-f0-9]{12}\.png$/.test(file)) return new Response("Not found", { status: 404 });
  try {
    const png = await readFile(path.join(process.env.CHARTS_DIR ?? "/data/charts", file));
    return new Response(png, { headers: { "Content-Type": "image/png" } });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
