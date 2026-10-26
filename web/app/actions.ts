"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { COOKIE, USERNAME, currentUser, getUser, saveUser } from "./users";

const PASSWORD = "123";

export async function login(form: FormData) {
  const username = String(form.get("username") ?? "").trim().toLowerCase();
  const next = String(form.get("next") ?? "/");
  if (form.get("password") !== PASSWORD || !USERNAME.test(username)) {
    redirect(`/login?error=1&next=${encodeURIComponent(next)}`);
  }
  if (!(await getUser(username))) {
    await saveUser({ username, displayName: username, role: "", instructions: "", chats: [] });
  }
  (await cookies()).set(COOKIE, username, {
    httpOnly: true,
    sameSite: "lax",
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
  await saveUser({
    ...user,
    displayName: field("displayName", 60) || user.username,
    role: field("role", 60),
    instructions: field("instructions", 2000),
  });
  revalidatePath("/", "layout");
  redirect("/profile?saved=1");
}
