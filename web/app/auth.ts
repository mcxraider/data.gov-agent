// The cookie -> user lookup. Split out of users.ts so the store (and its tests) need no Next runtime.
import { cookies } from "next/headers";
import { COOKIE, getUser } from "./users";

// ponytail: unsigned username cookie. The password is shared, so anyone can already log in as
// anyone; sign/encrypt the session when real auth arrives (Stage 9).
export async function currentUser() {
  const name = (await cookies()).get(COOKIE)?.value;
  return name ? getUser(name) : null;
}
