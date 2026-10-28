import Link from "next/link";
import { SearchBar } from "../SearchBar";

const CATEGORIES = [
  ["🎨", "Arts & Culture"], ["📗", "Education"], ["💼", "Economy"], ["🌿", "Environment"],
  ["📍", "Geospatial"], ["🏢", "Housing"], ["➕", "Health"], ["🧍", "Social"],
  ["🚗", "Transport"], ["⏱️", "Real-time APIs"],
];

// Static: the v2 API exposes no per-agency usage stats. Logos in public/agencies/<code>.png.
const AGENCIES = [
  ["NEA", "National Environment Agency (NEA)", "National Environment Agency", "420.2M API calls • 19.7K downloads"],
  ["HDB", "Housing & Development Board (HDB)", "Housing and Development Board", "8.3M API calls • 34.8K downloads"],
  ["ACRA", "Accounting and Corporate Regulatory Authority (ACRA)", "Accounting and Corporate Regulatory Authority", "4.8M API calls • 110.2K downloads"],
  ["MOH", "Ministry of Health (MOH)", "Ministry of Health", "121.9K API calls • 38.2K downloads"],
  ["MOE", "Ministry of Education (MOE)", "Ministry of Education", "64.7K API calls • 3.7K downloads"],
  ["BCA", "Building and Construction Authority (BCA)", "Building and Construction Authority", "734 API calls • 1.9K downloads"],
];

export default function Home() {
  return (
    <main>
      <section className="relative overflow-hidden pb-16 pt-10 text-center md:pb-24 md:pt-16">
        <svg
          className="absolute inset-x-0 top-40 -z-10 h-[420px] w-full"
          viewBox="0 0 1440 420"
          preserveAspectRatio="none"
          aria-hidden
        >
          <defs>
            <linearGradient id="fade" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#ece8fb" />
              <stop offset="1" stopColor="#ffffff" />
            </linearGradient>
          </defs>
          <path d="M0 140 C 240 40 420 220 720 120 S 1200 20 1440 110 V420 H0Z" fill="url(#fade)" opacity="0.7" />
          <path d="M0 210 C 300 120 520 280 820 190 S 1250 120 1440 200 V420 H0Z" fill="url(#fade)" />
        </svg>

        <h1 className="text-5xl font-bold tracking-tight sm:text-6xl md:text-7xl">
          Singapore&apos;s
          <br />
          <span className="text-slate-400">open data portal</span>
        </h1>
        <p className="mt-6 px-4 text-lg font-medium md:mt-10">Explore national datasets and access APIs for development.</p>

        <div className="mx-auto mt-5 max-w-xl px-6">
          <SearchBar />
        </div>

        <div className="mx-auto mt-10 flex max-w-3xl flex-wrap justify-center gap-3 px-6">
          {CATEGORIES.map(([icon, label]) => (
            <Link
              key={label}
              href={`/datasets?q=${encodeURIComponent(label)}`}
              className="flex items-center gap-2 rounded-full border border-slate-200 bg-white px-4 py-2 text-sm font-medium shadow-sm hover:border-brand"
            >
              <span aria-hidden>{icon}</span>
              {label}
            </Link>
          ))}
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 pb-20 md:px-8">
        <h2 className="text-center text-3xl tracking-tight md:text-4xl">
          <b className="font-semibold">4,500+</b> datasets from <b className="font-semibold">70+</b> government agencies
        </h2>
        <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {AGENCIES.map(([code, title, query, stats]) => (
            <Link
              key={title}
              href={`/datasets?q=${encodeURIComponent(query)}`}
              className="min-w-0 rounded-lg border border-slate-200 p-5 hover:border-brand"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/agencies/${code}.png`} alt={`${title} logo`} className="h-10 w-auto max-w-[180px] object-contain" />
              <p className="mt-3 truncate font-medium">{title}</p>
              <p className="mt-2 text-xs uppercase tracking-wider text-slate-500">{stats}</p>
            </Link>
          ))}
        </div>
        <p className="mt-8 text-center">
          <Link href="/datasets" className="text-sm font-medium text-brand hover:underline">
            View all datasets →
          </Link>
        </p>
      </section>

      <section className="mx-auto max-w-6xl px-4 pb-24 md:px-8">
        <h2 className="text-center text-4xl tracking-tight md:text-5xl">
          Create with <b className="font-semibold">confidence</b>
        </h2>
        <p className="mt-4 text-center text-lg text-slate-600">Find the right data to drive your vision</p>

        <div className="mt-12 grid items-center gap-6 rounded-2xl bg-slate-50 p-6 md:grid-cols-2 md:gap-10 md:p-10">
          <div>
            <div className="flex items-center gap-3">
              <svg viewBox="0 0 24 24" className="h-6 w-6 text-brand" fill="currentColor" aria-hidden>
                <path d="M12 2l1.9 5.6L19.5 9.5l-5.6 1.9L12 17l-1.9-5.6L4.5 9.5l5.6-1.9zM19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z" />
              </svg>
              <span className="rounded-full bg-brand-light px-3 py-1 text-xs font-medium text-brand">New · Prototype</span>
            </div>
            <h3 className="mt-5 text-3xl font-semibold tracking-tight">Ask the data.gov.sg agent</h3>
            <p className="mt-4 leading-7 text-slate-600">
              A prototype agent for policymakers, data scientists and analysts. Ask a question in plain English and it
              finds the right datasets, runs the numbers straight from the source data, and answers in seconds — with
              every figure citing the dataset it came from.
            </p>
            <Link
              href="/chat"
              className="mt-8 inline-flex items-center gap-2 rounded-full bg-brand px-6 py-3 font-medium text-white hover:bg-brand-dark"
            >
              Try the agent →
            </Link>
          </div>

          {/* Static preview of the chat page. */}
          <div className="rounded-2xl border border-slate-200 bg-white p-6 text-sm shadow-sm" aria-hidden>
            <div className="flex justify-end">
              <p className="rounded-3xl bg-slate-100 px-4 py-2.5">How have HDB resale prices changed since 2017?</p>
            </div>
            <p className="mt-5 leading-6 text-slate-800">
              Median resale prices <b>rose about 49%</b>, from $410,000 in 2017 to $610,000 in 2025, with the sharpest
              climb after 2020.
            </p>
            <div className="mt-4 flex flex-wrap gap-1.5">
              {["HDB · Resale flat prices from Jan-2017", "HDB · Resale Price Index"].map((s) => (
                <span key={s} className="rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-600">{s}</span>
              ))}
            </div>
            <div className="mt-6 rounded-full border border-slate-200 px-4 py-2.5 text-slate-400">Ask anything</div>
          </div>
        </div>
      </section>

      <footer className="border-t border-slate-200 px-4 py-8 md:px-8 text-center text-sm text-slate-500">
        This is not intended to be a full copy of data.gov.sg. It is a prototype built by Jerry Yang for a GovTech
        TAP submission.
      </footer>
    </main>
  );
}
