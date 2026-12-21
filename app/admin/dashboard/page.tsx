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
    <AdminGuard require="support">
      <AdminDashboardContent />
    </AdminGuard>
  );
}

async function AdminDashboardContent() {
  const supabase = getServerSupabase();
  // Counts use real status enums: seller_applications ('submitted' /
  // 'under_review'), products ('pending_review'), withdrawal_requests
  // ('pending_review') — not the invented 'pending'/'requested' values
  // used in an earlier, incorrect version of this page.
  const [{ count: openApplications }, { count: pendingProducts }, { count: openWithdrawals }] =
    await Promise.all([
      supabase
        .from("seller_applications")
        .select("*", { count: "exact", head: true })
        .in("status", ["submitted", "under_review"]),
      supabase
        .from("products")
        .select("*", { count: "exact", head: true })
        .eq("status", "pending_review"),
      supabase
        .from("withdrawal_requests")
        .select("*", { count: "exact", head: true })
        .eq("status", "pending_review"),
    ]);

  return (
    <div className="container-page py-8">
      <h1 className="font-heading mb-6 text-2xl font-bold">Admin dashboard</h1>
      <div className="grid gap-4 sm:grid-cols-3">
        <Link href="/admin/sellers" className="card p-4 hover:shadow-md">
          <p className="text-xs text-slate-500">Open seller applications</p>
          <p className="text-2xl font-semibold">{openApplications ?? 0}</p>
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
          View admin roles
        </Link>
      </div>
      <div className="mt-6 card border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
        Three real, pre-existing gaps in the frozen schema mean some of what&apos;s
        listed above now calls a proposed-but-not-yet-authorized database
        function: there&apos;s no live RPC yet to approve/reject a product, decide
        a seller application, or grant/revoke an admin role. No SQL has been
        written or executed to add these — see{" "}
        <code>NOT_IMPLEMENTED_YET.md</code> for exactly what&apos;s missing, what
        has been designed, and why.
      </div>
    </div>
  );
}
