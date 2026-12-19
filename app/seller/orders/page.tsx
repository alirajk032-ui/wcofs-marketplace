import { isSupabaseConfigured } from "@/lib/supabase/client";
import SupabaseGate from "@/components/SupabaseGate";
import { getCurrentProfile } from "@/lib/api/auth";
import { getMySeller, getSellerOrderLines } from "@/lib/api/sellers";

export default async function SellerOrdersPage() {
  if (!isSupabaseConfigured()) {
    return (
      <div className="container-page py-8">
        <SupabaseGate feature="Seller order view">
          <div />
        </SupabaseGate>
      </div>
    );
  }

  const profile = await getCurrentProfile();
  if (!profile) return <div className="container-page py-8">Not signed in.</div>;

  const { data: seller } = await getMySeller(profile.id);
  if (!seller) return <div className="container-page py-8">No seller account.</div>;

  // There is no direct RLS SELECT on order_items for a seller — the real
  // schema deliberately routes this through the seller_order_lines() RPC,
  // which strips buyer identity (see its comment in
  // database/original/011_business_functions.sql).
  const { data: lines } = await getSellerOrderLines(100, 0);

  return (
    <div className="container-page py-8">
      <h1 className="font-heading mb-6 text-2xl font-bold">Orders</h1>
      {(!lines || lines.length === 0) && (
        <p className="text-sm text-slate-500">No paid orders yet.</p>
      )}
      <div className="space-y-2">
        {(lines ?? []).map((line) => (
          <div key={line.order_line_id} className="card flex items-center justify-between p-4">
            <div>
              <p className="text-sm font-medium">
                {line.order_ref} — {line.product_name} × {line.quantity} @ {line.unit_price_usdt}
              </p>
              <p className="text-xs text-slate-500">
                {new Date(line.ordered_at).toLocaleString()}
              </p>
            </div>
            <span className="rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-medium text-brand-700">
              {line.order_status}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
