import { redirect } from "next/navigation";
import { Suspense } from "react";
import { UserMenu } from "../UserMenu";
import { currentUser } from "../users";
import { ChatApp } from "./ChatApp";

export default async function ChatPage() {
  const user = await currentUser();
  if (!user) redirect("/login");
  return (
    <Suspense>
      <ChatApp menu={<UserMenu name={user.displayName} up />} />
    </Suspense>
  );
}
