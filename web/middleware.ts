import { NextResponse, type NextRequest } from "next/server";

// Whole site sits behind login. Only checks the cookie exists; pages re-read the user file.
export function middleware(req: NextRequest) {
  if (req.cookies.get("user")) return NextResponse.next();
  if (req.nextUrl.pathname.startsWith("/api/")) return new NextResponse("Unauthorized", { status: 401 });
  const url = new URL("/login", req.url);
  url.searchParams.set("next", req.nextUrl.pathname + req.nextUrl.search);
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/((?!login|_next/|favicon.ico|agencies/|sample-chart.svg).*)"],
};
