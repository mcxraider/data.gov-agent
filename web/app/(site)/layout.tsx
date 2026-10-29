import Link from "next/link";
import { redirect } from "next/navigation";
import { Logo } from "../Logo";
import { UserMenu } from "../UserMenu";
import { currentUser } from "../auth";

export default async function SiteLayout({ children }: { children: React.ReactNode }) {
  const user = await currentUser();
  if (!user) redirect("/login"); // cookie present but no user file (e.g. data wiped)

  return (
    <>
      <header className="mx-auto flex max-w-7xl items-center justify-between px-4 py-4 md:px-8 md:py-5">
        <Logo />
        <nav className="flex items-center gap-4 text-sm md:gap-8 font-medium text-slate-800">
          <Link href="/datasets" className="hover:text-brand">Datasets</Link>
          <Link href="/chat" className="hover:text-brand">Chat</Link>
          <a href="https://guide.data.gov.sg" className="hidden hover:text-brand sm:inline">Guide</a>
          <a href="#" className="hidden hover:text-brand sm:inline">Feedback</a>
          <UserMenu name={user.displayName} />
        </nav>
      </header>
      {children}
    </>
  );
}
