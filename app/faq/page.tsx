export const metadata = { title: "FAQ" };

const faqs = [
  {
    q: "Is WCOFS live yet?",
    a: "No. This is a pre-launch build. No real accounts, orders, or payments exist yet — see the build status page for exactly what's connected.",
  },
  {
    q: "How do I become a seller?",
    a: "Create a buyer account, then apply from the \"Sell on WCOFS\" link. An admin reviews every application before your seller account becomes active.",
  },
  {
    q: "What currency are prices in?",
    a: "USDT. A payment provider for actually settling USDT payments has not been connected yet.",
  },
  {
    q: "Why can't I withdraw my balance?",
    a: "Withdrawals require your payout address to pass an EIP-55 checksum check, performed by a backend worker that hasn't been built yet. Your withdrawal request is still recorded for admin review.",
  },
];

export default function FaqPage() {
  return (
    <div className="container-page max-w-2xl py-12">
      <h1 className="font-heading mb-6 text-2xl font-bold text-slate-900">
        Frequently asked questions
      </h1>
      <div className="space-y-6">
        {faqs.map((item) => (
          <div key={item.q}>
            <p className="font-semibold text-slate-900">{item.q}</p>
            <p className="mt-1 text-sm text-slate-600">{item.a}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
