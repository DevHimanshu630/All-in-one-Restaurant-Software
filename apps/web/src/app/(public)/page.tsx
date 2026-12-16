import Link from "next/link";

// Placeholder front page. The public landing and pricing page is RMS-370.
export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center px-6 py-16">
      <p className="text-sm font-semibold text-brand">RMS</p>
      <h1 className="mt-2 text-3xl font-semibold tracking-tight text-ink">
        Restaurant management, in one place
      </h1>
      <p className="mt-3 text-muted">
        Billing, orders, kitchen and reports for every outlet of your
        restaurant.
      </p>
      <div className="mt-8 flex flex-wrap gap-3">
        <Link
          href="/signup"
          className="inline-flex h-11 items-center rounded-control bg-brand px-5 text-[15px] font-medium text-on-brand hover:bg-brand-strong"
        >
          Create an account
        </Link>
        <Link
          href="/login"
          className="inline-flex h-11 items-center rounded-control border border-line bg-surface px-5 text-[15px] font-medium text-ink hover:bg-canvas"
        >
          Sign in
        </Link>
      </div>
    </main>
  );
}
