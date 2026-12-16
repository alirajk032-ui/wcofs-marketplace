import { isSupabaseConfigured } from "@/lib/supabase/client";
import SupabaseGate from "@/components/SupabaseGate";
import AdminGuard from "@/components/AdminGuard";
import { getServerSupabase } from "@/lib/supabase/server";
import WithdrawalReviewRow from "@/components/WithdrawalReviewRow";

export default async function AdminOrdersPage() {
  if (!isSupabaseConfigured()) {
    return (
      <div className="container-page py-8">
        <SupabaseGate feature="Order and withdrawal review">
          <div />
        </SupabaseGate>
      </div>
    );
  }
  return (
    <AdminGuard>
      <AdminOrdersContent />
    </AdminGuard>
  );
}

async function AdminOrdersContent() {
  const supabase = getServerSupabase();
  const { data: withdrawals } = await supabase
    .from("withdrawal_requests")
    .select("*, sellers(business_name, address_checksum_status)")
    .eq("status", "requested")
    .order("requested_at", { ascending: true });

  const { data: recentOrders } = await supabase
    .from("orders")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(50);

  return (
    <div className="container-page py-8">
      <h1 className="font-heading mb-6 text-2xl font-bold">Withdrawal requests</h1>
      <div className="space-y-2">
        {(withdrawals ?? []).map((w: any) => (
          <WithdrawalReviewRow key={w.id} withdrawal={w} />
        ))}
        {(!withdrawals || withdrawals.length === 0) && (
          <p className="text-sm text-slate-500">No pending withdrawal requests.</p>
        )}
      </div>

      <h2 className="font-heading mb-3 mt-10 text-lg font-bold">Recent orders</h2>
      <div className="space-y-1">
        {(recentOrders ?? []).map((order) => (
          <div key={order.id} className="flex justify-between border-b border-slate-100 py-2 text-sm">
            <span>#{order.id.slice(0, 8)}</span>
            <span>{order.total_amount} {order.currency_code}</span>
            <span className="text-slate-500">{order.status}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
