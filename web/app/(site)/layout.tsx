import Link from "next/link";
import { redirect } from "next/navigation";
import { Logo } from "../Logo";
import { UserMenu } from "../UserMenu";
import { currentUser } from "../users";

export default async function SiteLayout({ children }: { children: React.ReactNode }) {
  const user = await currentUser();
  if (!user) redirect("/login"); // cookie present but no user file (e.g. data wiped)

  return (
    <>
      <header className="mx-auto flex max-w-7xl items-center justify-between px-8 py-5">
        <Logo />
        <nav className="flex items-center gap-8 text-sm font-medium text-slate-800">
          <Link href="/datasets" className="hover:text-brand">Datasets</Link>
          <a href="https://guide.data.gov.sg" className="hover:text-brand">Guide</a>
          <a href="#" className="hover:text-brand">Feedback</a>
          <UserMenu name={user.displayName} />
        </nav>
      </header>
      {children}
    </>
  );
}
