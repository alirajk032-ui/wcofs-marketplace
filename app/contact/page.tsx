export const metadata = { title: "Contact" };

export default function ContactPage() {
  return (
    <div className="container-page max-w-md py-12">
      <h1 className="font-heading mb-4 text-2xl font-bold text-slate-900">Contact</h1>
      <p className="text-sm text-slate-600">
        A support-ticket system isn&apos;t built yet (there&apos;s no support_tickets
        table in the current schema, and adding one isn&apos;t part of the
        approved designs so far). Rather than show a contact form that
        quietly goes nowhere, this page is honest about that:
      </p>
      <p className="mt-4 rounded-md border border-slate-200 bg-slate-50 p-4 text-sm">
        For now, reach the project owner directly through whatever channel
        you already use with them. A real support workflow can be
        designed and built once it&apos;s prioritized.
      </p>
    </div>
  );
}
