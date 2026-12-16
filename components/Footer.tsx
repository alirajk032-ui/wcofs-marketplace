import Link from "next/link";

export default function Footer() {
  return (
    <footer className="mt-16 border-t border-slate-200 bg-brand-900 text-slate-200">
      <div className="container-page grid gap-8 py-10 text-sm sm:grid-cols-4">
        <div>
          <p className="font-heading text-lg font-bold text-white">WCOFS</p>
          <p className="mt-2 text-slate-400">World Class Online Free Shop.</p>
        </div>
        <div>
          <p className="font-semibold text-white">For buyers</p>
          <ul className="mt-2 space-y-1 text-slate-400">
            <li><Link href="/shop" className="hover:text-white">Browse products</Link></li>
            <li><Link href="/account/orders" className="hover:text-white">Order tracking</Link></li>
            <li><Link href="/refund-policy" className="hover:text-white">Refund policy</Link></li>
          </ul>
        </div>
        <div>
          <p className="font-semibold text-white">For sellers</p>
          <ul className="mt-2 space-y-1 text-slate-400">
            <li><Link href="/seller/apply" className="hover:text-white">Apply to sell</Link></li>
            <li><Link href="/seller/dashboard" className="hover:text-white">Seller dashboard</Link></li>
            <li><Link href="/seller/payouts" className="hover:text-white">Payouts</Link></li>
          </ul>
        </div>
        <div>
          <p className="font-semibold text-white">Company</p>
          <ul className="mt-2 space-y-1 text-slate-400">
            <li><Link href="/faq" className="hover:text-white">FAQ</Link></li>
            <li><Link href="/terms" className="hover:text-white">Terms</Link></li>
            <li><Link href="/privacy" className="hover:text-white">Privacy</Link></li>
            <li><Link href="/contact" className="hover:text-white">Contact</Link></li>
            <li><Link href="/status" className="hover:text-white">Build status</Link></li>
          </ul>
        </div>
      </div>
      <div className="border-t border-brand-800 py-4 text-center text-xs text-slate-400">
        © {new Date().getFullYear()} WCOFS. Pre-launch build — not accepting real orders yet.
      </div>
    </footer>
  );
}
