"use server";

import { revalidatePath } from "next/cache";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { currentUser } from "./auth";
import { COOKIE, USERNAME, ensureUser, mutate, safeEqual, signSession } from "./users";

// ponytail: one shared password for trusted testers. Per-user passwords before strangers get in.
export async function login(form: FormData) {
  const username = String(form.get("username") ?? "").trim().toLowerCase();
  const next = String(form.get("next") ?? "/");
  const password = process.env.APP_PASSWORD ?? "";
  // An unset APP_PASSWORD rejects everyone rather than accepting "".
  if (!password || !safeEqual(String(form.get("password") ?? ""), password) || !USERNAME.test(username)) {
    redirect(`/login?error=1&next=${encodeURIComponent(next)}`);
  }
  await ensureUser(username);
  (await cookies()).set(COOKIE, signSession(username), {
    httpOnly: true,
    sameSite: "lax",
    // ngrok terminates TLS and says so here; plain http://localhost sends nothing.
    secure: (await headers()).get("x-forwarded-proto") === "https",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
  // Only same-site paths: "//evil.com" would be an open redirect.
  redirect(next.startsWith("/") && !next.startsWith("//") ? next : "/");
}

export async function logout() {
  (await cookies()).delete(COOKIE);
  redirect("/login");
}

export async function saveProfile(form: FormData) {
  const user = await currentUser();
  if (!user) redirect("/login");
  const field = (k: string, max: number) => String(form.get(k) ?? "").trim().slice(0, max);
  // Through `mutate`, so a chat turn saved while this form was open is not clobbered.
  await mutate(user.username, (u) => {
    u.displayName = field("displayName", 60) || u.username;
    u.role = field("role", 60);
    u.instructions = field("instructions", 2000);
  });
  revalidatePath("/", "layout");
  redirect("/profile?saved=1");
}
