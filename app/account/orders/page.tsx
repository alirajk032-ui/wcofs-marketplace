import { isSupabaseConfigured } from "@/lib/supabase/client";
import SupabaseGate from "@/components/SupabaseGate";
import { getCurrentProfile } from "@/lib/api/auth";
import { getBuyerOrders } from "@/lib/api/orders";

export default async function BuyerOrdersPage() {
  if (!isSupabaseConfigured()) {
    return (
      <div className="container-page py-8">
        <SupabaseGate feature="Order history">
          <div />
        </SupabaseGate>
      </div>
    );
  }

  const profile = await getCurrentProfile();
  if (!profile) {
    return <div className="container-page py-8">Not signed in.</div>;
  }

  const { data: orders } = await getBuyerOrders(profile.id);

  return (
    <div className="container-page py-8">
      <h1 className="font-heading mb-6 text-2xl font-bold">My orders</h1>
      {!orders || orders.length === 0 ? (
        <p className="text-sm text-slate-500">You haven't placed any orders yet.</p>
      ) : (
        <div className="space-y-3">
          {orders.map((order) => (
            <div key={order.id} className="card p-4">
              <div className="flex items-center justify-between">
                <p className="font-medium">
                  Order #{order.id.slice(0, 8)} — {order.total_amount} {order.currency_code}
                </p>
                <span className="rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-medium text-brand-700">
                  {order.status}
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-500">
                Placed {new Date(order.created_at).toLocaleString()}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
