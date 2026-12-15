import Link from "next/link";

// Placeholder front page. The public landing and pricing page is RMS-370,
// and sign-in arrives with the authentication stories.
export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center px-6 py-16">
      <p className="text-sm font-medium text-brand">RMS</p>
      <h1 className="mt-2 text-3xl font-semibold tracking-tight text-ink">
        Restaurant management, in one place
      </h1>
      <p className="mt-3 text-muted">
        Billing, orders, kitchen and reports for every outlet of your
        restaurant.
      </p>
      <div className="mt-8 flex flex-wrap gap-3">
        <Link
          href="/dashboard"
          className="inline-flex h-10 items-center rounded-control bg-brand px-4 text-sm font-medium text-on-brand hover:bg-brand-strong"
        >
          Open restaurant dashboard
        </Link>
        <Link
          href="/platform"
          className="inline-flex h-10 items-center rounded-control border border-line bg-surface px-4 text-sm font-medium text-ink hover:bg-canvas"
        >
          Open platform admin
        </Link>
      </div>
    </main>
  );
}
