export const metadata = { title: "Refund Policy" };

export default function RefundPolicyPage() {
  return (
    <div className="container-page max-w-2xl py-12 text-sm leading-relaxed text-slate-700">
      <h1 className="font-heading mb-6 text-2xl font-bold text-slate-900">Refund Policy</h1>

      <p className="mb-4 rounded-md bg-amber-50 p-3 text-amber-900">
        Draft placeholder. The real `apply_refund` database function
        already exists (database/original/011_business_functions.sql) and
        writes a proper ledger_entries row when a refund is applied — but
        no payment provider is connected yet, so no refund can actually be
        executed end-to-end today.
      </p>

      <h2 className="mt-6 font-heading text-lg font-semibold text-slate-900">Eligibility</h2>
      <p className="mt-2">
        Specific eligibility windows and conditions (e.g. &quot;within N days of
        delivery&quot;) are open business decisions and have not been approved
        — flagged rather than invented, per this project&apos;s standing rule
        against inventing business rules.
      </p>

      <h2 className="mt-6 font-heading text-lg font-semibold text-slate-900">
        Refund-retry behaviour
      </h2>
      <p className="mt-2">
        If a refund fails partway through (e.g. the payment provider&apos;s
        side fails after our side records it), the retry design in{" "}
        <code>security/design/STEP6_F06_REFUND_RETRY_DESIGN.md</code>{" "}
        proposes a separate retry-tracking table rather than reopening the
        append-only <code>payment_provider_events</code> table. That design
        is approved at the design level; its SQL has not been written or
        executed.
      </p>
    </div>
  );
}
