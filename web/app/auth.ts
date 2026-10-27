// The cookie -> user lookup. Split out of users.ts so the store (and its tests) need no Next runtime.
import { cookies } from "next/headers";
import { COOKIE, getUser, verifySession } from "./users";

// The cookie is signed (see signSession), so a forged `user=alice` resolves to nobody.
export async function currentUser() {
  const name = verifySession((await cookies()).get(COOKIE)?.value);
  return name ? getUser(name) : null;
}
