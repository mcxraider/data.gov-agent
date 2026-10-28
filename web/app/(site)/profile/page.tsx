import { redirect } from "next/navigation";
import { saveProfile } from "../../actions";
import { currentUser } from "../../auth";

const ROLES = ["Policymaker", "Data scientist", "Analyst", "Researcher", "Journalist"];
const input = "mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-base font-normal outline-none focus:border-brand";

export default async function ProfilePage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string }>;
}) {
  const user = await currentUser();
  if (!user) redirect("/login");
  const { saved } = await searchParams;

  return (
    <main className="mx-auto max-w-2xl px-6 py-10">
      <h1 className="text-3xl font-semibold tracking-tight">Profile</h1>
      <p className="mt-1 text-sm text-slate-500">
        Signed in as <span className="font-mono">{user.username}</span>. The agent uses this to tailor its answers.
      </p>

      <form action={saveProfile} className="mt-8 space-y-6">
        <label className="block text-sm font-medium">
          What should the agent call you?
          <input name="displayName" defaultValue={user.displayName} maxLength={60} className={input} />
        </label>
        <label className="block text-sm font-medium">
          What do you do?
          <input name="role" list="roles" defaultValue={user.role} maxLength={60} placeholder="e.g. Policymaker" className={input} />
          <datalist id="roles">
            {ROLES.map((r) => (
              <option key={r} value={r} />
            ))}
          </datalist>
        </label>
        <label className="block text-sm font-medium">
          How should the agent respond to you?
          <textarea
            name="instructions"
            defaultValue={user.instructions}
            maxLength={2000}
            rows={6}
            placeholder="e.g. Keep answers short, show figures in a table, use SGD."
            className={input}
          />
        </label>
        <div className="flex items-center gap-4">
          <button className="rounded-full bg-brand px-6 py-2.5 font-medium text-white hover:bg-brand-dark">Save</button>
          {saved && <span className="text-sm text-green-700">Saved.</span>}
        </div>
      </form>
    </main>
  );
}
