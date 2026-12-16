import { isSupabaseConfigured } from "@/lib/supabase/client";
import SupabaseGate from "@/components/SupabaseGate";
import { getCurrentProfile } from "@/lib/api/auth";
import { getServerSupabase } from "@/lib/supabase/server";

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

  const supabase = getServerSupabase();
  const { data: seller } = await supabase
    .from("sellers")
    .select("id,status")
    .eq("profile_id", profile.id)
    .single();

  if (!seller) return <div className="container-page py-8">No seller account.</div>;

  // order_items rows reference seller_id directly in the original schema,
  // so a seller's "orders" view is really their order_items, joined back
  // to the parent order for status/date.
  const { data: items } = await supabase
    .from("order_items")
    .select("*, orders(id, status, created_at)")
    .eq("seller_id", seller.id)
    .order("id", { ascending: false })
    .limit(100);

  return (
    <div className="container-page py-8">
      <h1 className="font-heading mb-6 text-2xl font-bold">Orders</h1>
      {(!items || items.length === 0) && (
        <p className="text-sm text-slate-500">No orders yet.</p>
      )}
      <div className="space-y-2">
        {(items ?? []).map((item: any) => (
          <div key={item.id} className="card flex items-center justify-between p-4">
            <div>
              <p className="text-sm font-medium">
                Order #{item.orders?.id?.slice(0, 8)} — qty {item.quantity} @ {item.unit_price}
              </p>
              <p className="text-xs text-slate-500">
                {item.orders?.created_at && new Date(item.orders.created_at).toLocaleString()}
              </p>
            </div>
            <span className="rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-medium text-brand-700">
              {item.orders?.status}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
