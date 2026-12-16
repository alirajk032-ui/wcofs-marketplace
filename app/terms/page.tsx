export const metadata = { title: "Terms of Service" };

export default function TermsPage() {
  return (
    <div className="container-page max-w-2xl py-12 text-sm leading-relaxed text-slate-700">
      <h1 className="font-heading mb-6 text-2xl font-bold text-slate-900">Terms of Service</h1>

      <p className="mb-4 rounded-md bg-amber-50 p-3 text-amber-900">
        Draft placeholder. WCOFS has not launched; no real orders, payments,
        or accounts exist yet. This page states the structure the final
        terms will follow — the specific figures below (fees, timelines)
        are open business decisions, not yet approved, and must not be
        treated as final until the project owner confirms them.
      </p>

      <h2 className="mt-6 font-heading text-lg font-semibold text-slate-900">1. What WCOFS is</h2>
      <p className="mt-2">
        WCOFS is a marketplace connecting independent sellers with buyers.
        WCOFS is not the seller of record for listed products; each seller
        is responsible for their own listings, fulfillment, and compliance
        with applicable law.
      </p>

      <h2 className="mt-6 font-heading text-lg font-semibold text-slate-900">2. Accounts</h2>
      <p className="mt-2">
        Buyers and sellers register their own accounts. Seller accounts
        require admin approval before they can list products. WCOFS may
        suspend a seller account for cause, with a stated reason, pending
        review.
      </p>

      <h2 className="mt-6 font-heading text-lg font-semibold text-slate-900">3. Orders and payments</h2>
      <p className="mt-2">
        Orders are settled in USDT. <strong>A real payment provider has not
        yet been selected or connected</strong> — this section will be
        completed once that decision is made.
      </p>

      <h2 className="mt-6 font-heading text-lg font-semibold text-slate-900">4. Refunds</h2>
      <p className="mt-2">
        See the <a href="/refund-policy" className="text-brand-600 underline">Refund Policy</a>.
      </p>

      <h2 className="mt-6 font-heading text-lg font-semibold text-slate-900">5. Changes</h2>
      <p className="mt-2">
        These terms may change before launch. Material changes after
        launch will be announced in advance.
      </p>
    </div>
  );
}
