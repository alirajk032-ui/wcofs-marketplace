export const metadata = { title: "Privacy Policy" };

export default function PrivacyPage() {
  return (
    <div className="container-page max-w-2xl py-12 text-sm leading-relaxed text-slate-700">
      <h1 className="font-heading mb-6 text-2xl font-bold text-slate-900">Privacy Policy</h1>

      <p className="mb-4 rounded-md bg-amber-50 p-3 text-amber-900">
        Draft placeholder — not final. In particular, the retention period
        for profile data and audit logs is an open decision (see
        security/design/STEP7_F07_PROFILE_AUDIT_DESIGN.md: profile
        create/delete auditing is designed but implementation is blocked
        until this policy is confirmed). Nothing below invents a specific
        retention period.
      </p>

      <h2 className="mt-6 font-heading text-lg font-semibold text-slate-900">What we collect</h2>
      <ul className="mt-2 list-disc space-y-1 pl-5">
        <li>Account information you provide (email, display name).</li>
        <li>Seller business information, if you apply to sell.</li>
        <li>Orders, products, and ledger entries needed to operate the marketplace.</li>
        <li>
          Security audit logs of sensitive actions (ledger adjustments,
          role changes, moderation decisions) — see{" "}
          <code>security/design/STEP2_F04_AUDIT_HARDENING_DESIGN.md</code>.
        </li>
      </ul>

      <h2 className="mt-6 font-heading text-lg font-semibold text-slate-900">What we redact</h2>
      <p className="mt-2">
        Audit logs automatically redact values under keys that look like
        secrets or tokens before they are ever stored, and omit free-text
        memo fields from ledger audit entries entirely rather than
        attempting partial redaction.
      </p>

      <h2 className="mt-6 font-heading text-lg font-semibold text-slate-900">Retention</h2>
      <p className="mt-2">
        A specific retention period has not been confirmed yet. This
        section will be completed once the project owner approves one.
      </p>
    </div>
  );
}
