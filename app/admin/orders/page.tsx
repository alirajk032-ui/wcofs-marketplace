import { isSupabaseConfigured } from "@/lib/supabase/client";
import SupabaseGate from "@/components/SupabaseGate";
import AdminGuard from "@/components/AdminGuard";
import { listPendingWithdrawals, listRecentOrders } from "@/lib/api/admin";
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
    <AdminGuard require="finance_reviewer">
      <AdminOrdersContent />
    </AdminGuard>
  );
}

async function AdminOrdersContent() {
  const { data: withdrawals } = await listPendingWithdrawals();
  const { data: recentOrders } = await listRecentOrders(50);

  return (
    <div className="container-page py-8">
      <h1 className="font-heading mb-6 text-2xl font-bold">Withdrawal requests</h1>
      <div className="space-y-2">
        {(withdrawals ?? []).map((w) => (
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
            <span>{order.order_ref}</span>
            <span>
              {order.total_usdt} USDT ({order.display_currency})
            </span>
            <span className="text-slate-500">{order.status}</span>
          </div>
        ))}
        {(!recentOrders || recentOrders.length === 0) && (
          <p className="text-sm text-slate-500">No orders yet.</p>
        )}
      </div>
    </div>
  );
}
