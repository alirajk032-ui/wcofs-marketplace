export default function Footer() {
  return (
    <footer className="mt-16 border-t border-slate-200 bg-brand-900 text-slate-200">
      <div className="container-page grid gap-8 py-10 text-sm sm:grid-cols-3">
        <div>
          <p className="font-heading text-lg font-bold text-white">WCOFS</p>
          <p className="mt-2 text-slate-400">World Class Online Free Shop.</p>
        </div>
        <div>
          <p className="font-semibold text-white">For buyers</p>
          <ul className="mt-2 space-y-1 text-slate-400">
            <li>Browse products</li>
            <li>Order tracking</li>
            <li>Refund policy</li>
          </ul>
        </div>
        <div>
          <p className="font-semibold text-white">For sellers</p>
          <ul className="mt-2 space-y-1 text-slate-400">
            <li>Apply to sell</li>
            <li>Seller dashboard</li>
            <li>Payouts</li>
          </ul>
        </div>
      </div>
      <div className="border-t border-brand-800 py-4 text-center text-xs text-slate-400">
        © {new Date().getFullYear()} WCOFS. Pre-launch build — not accepting real orders yet.
      </div>
    </footer>
  );
}
