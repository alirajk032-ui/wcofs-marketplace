import Link from "next/link";
import { isSupabaseConfigured } from "@/lib/supabase/client";
import SupabaseGate from "@/components/SupabaseGate";
import { getCurrentProfile } from "@/lib/api/auth";
import { getServerSupabase } from "@/lib/supabase/server";
import { getSellerBalance } from "@/lib/api/sellers";

export default async function SellerDashboardPage() {
  if (!isSupabaseConfigured()) {
    return (
      <div className="container-page py-8">
        <SupabaseGate feature="The seller dashboard">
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
    .select("*")
    .eq("profile_id", profile.id)
    .single();

  if (!seller) {
    return (
      <div className="container-page py-8">
        <p className="text-sm text-slate-600">
          You don't have a seller account yet.{" "}
          <Link href="/seller/apply" className="text-brand-600 underline">
            Apply here
          </Link>
          .
        </p>
      </div>
    );
  }

  if (seller.status !== "active") {
    return (
      <div className="container-page py-8">
        <span className="badge-blocked">Status: {seller.status}</span>
        <p className="mt-2 text-sm text-slate-600">
          {seller.status === "pending" &&
            "Your seller application is awaiting admin approval."}
          {seller.status === "suspended" &&
            `Your seller account is suspended${seller.suspended_reason ? `: ${seller.suspended_reason}` : "."}`}
          {seller.status === "rejected" && "Your seller application was rejected."}
        </p>
      </div>
    );
  }

  const { data: balance } = await getSellerBalance(seller.id);

  return (
    <div className="container-page py-8">
      <h1 className="font-heading mb-6 text-2xl font-bold">Seller dashboard</h1>
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <div className="card p-4">
          <p className="text-xs text-slate-500">Available balance</p>
          <p className="text-xl font-semibold">{balance?.available_balance ?? "—"}</p>
        </div>
        <div className="card p-4">
          <p className="text-xs text-slate-500">Business</p>
          <p className="text-xl font-semibold">{seller.business_name}</p>
        </div>
        <div className="card p-4">
          <p className="text-xs text-slate-500">Status</p>
          <p className="text-xl font-semibold capitalize">{seller.status}</p>
        </div>
      </div>
      <div className="flex gap-3">
        <Link href="/seller/products" className="btn-secondary">Manage products</Link>
        <Link href="/seller/orders" className="btn-secondary">Orders</Link>
        <Link href="/seller/payouts" className="btn-secondary">Payouts</Link>
      </div>
    </div>
  );
}
