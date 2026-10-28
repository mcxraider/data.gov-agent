import { login } from "../actions";
import { Logo } from "../Logo";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; next?: string }>;
}) {
  const { error, next = "/" } = await searchParams;
  return (
    <main className="grid min-h-screen place-items-center bg-gradient-to-b from-[#ece8fb] to-white px-6">
      <form action={login} className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <Logo />
        <h1 className="mt-6 text-2xl font-semibold tracking-tight">Sign in</h1>
        <p className="mt-1 text-sm text-slate-500">New username? An account is created for you.</p>
        <input type="hidden" name="next" value={next} />
        <label className="mt-6 block text-sm font-medium">
          Username
          <input
            name="username"
            required
            autoFocus
            autoComplete="username"
            pattern="[A-Za-z0-9_\-]{1,32}"
            title="Letters, numbers, - or _ (max 32)"
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-base font-normal outline-none focus:border-brand"
          />
        </label>
        <label className="mt-4 block text-sm font-medium">
          Password
          <input
            name="password"
            type="password"
            required
            autoComplete="current-password"
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-base font-normal outline-none focus:border-brand"
          />
        </label>
        {error && <p className="mt-3 text-sm text-red-600">Wrong username or password.</p>}
        <button className="mt-6 w-full rounded-full bg-brand py-2.5 font-medium text-white hover:bg-brand-dark">
          Sign in
        </button>
      </form>
    </main>
  );
}
