import Link from "next/link";
import { isSupabaseConfigured } from "@/lib/supabase/client";
import SupabaseGate from "@/components/SupabaseGate";
import AdminGuard from "@/components/AdminGuard";
import { getServerSupabase } from "@/lib/supabase/server";

export default async function AdminDashboardPage() {
  if (!isSupabaseConfigured()) {
    return (
      <div className="container-page py-8">
        <SupabaseGate feature="The admin dashboard">
          <div />
        </SupabaseGate>
      </div>
    );
  }

  return (
    <AdminGuard>
      <AdminDashboardContent />
    </AdminGuard>
  );
}

async function AdminDashboardContent() {
  const supabase = getServerSupabase();
  const [{ count: pendingSellers }, { count: pendingProducts }, { count: openWithdrawals }] =
    await Promise.all([
      supabase.from("sellers").select("*", { count: "exact", head: true }).eq("status", "pending"),
      supabase
        .from("products")
        .select("*", { count: "exact", head: true })
        .eq("status", "pending_review"),
      supabase
        .from("withdrawal_requests")
        .select("*", { count: "exact", head: true })
        .eq("status", "requested"),
    ]);

  return (
    <div className="container-page py-8">
      <h1 className="font-heading mb-6 text-2xl font-bold">Admin dashboard</h1>
      <div className="grid gap-4 sm:grid-cols-3">
        <Link href="/admin/sellers" className="card p-4 hover:shadow-md">
          <p className="text-xs text-slate-500">Pending seller applications</p>
          <p className="text-2xl font-semibold">{pendingSellers ?? 0}</p>
        </Link>
        <Link href="/admin/products" className="card p-4 hover:shadow-md">
          <p className="text-xs text-slate-500">Products awaiting review</p>
          <p className="text-2xl font-semibold">{pendingProducts ?? 0}</p>
        </Link>
        <Link href="/admin/orders" className="card p-4 hover:shadow-md">
          <p className="text-xs text-slate-500">Open withdrawal requests</p>
          <p className="text-2xl font-semibold">{openWithdrawals ?? 0}</p>
        </Link>
      </div>
      <div className="mt-4">
        <Link href="/admin/users" className="btn-secondary">
          Manage users &amp; roles
        </Link>
      </div>
      <div className="mt-6 card border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
        Ledger adjustments, seller suspension and role grants use the
        two-person-approval functions designed in
        security/design/STEP3_F02_SERVICE_ROLE_DESIGN_v2.md. Those SQL
        functions are drafted in database/migrations/012 but not yet
        executed anywhere (see README_APP.md), so the corresponding admin
        actions below are shown but will fail against a live database until
        that migration is reviewed and applied.
      </div>
    </div>
  );
}
