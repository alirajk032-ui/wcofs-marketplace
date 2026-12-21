import Link from "next/link";
import { isSupabaseConfigured } from "@/lib/supabase/client";
import SupabaseGate from "@/components/SupabaseGate";
import { getCurrentProfile } from "@/lib/api/auth";
import { getMySeller, getMySellerApplications, getSellerBalance } from "@/lib/api/sellers";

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

  const { data: seller } = await getMySeller(profile.id);

  if (!seller) {
    const { data: applications } = await getMySellerApplications(profile.id);
    const latest = applications?.[0];
    return (
      <div className="container-page py-8">
        <h1 className="font-heading mb-4 text-2xl font-bold">Seller dashboard</h1>
        {latest ? (
          <div className="card max-w-md p-4">
            <p className="text-sm text-slate-600">Your application: {latest.shop_name}</p>
            <span className="badge-blocked mt-2 inline-block">{latest.status}</span>
            {latest.applicant_message && (
              <p className="mt-2 text-sm text-slate-600">{latest.applicant_message}</p>
            )}
          </div>
        ) : (
          <p className="text-sm text-slate-600">
            You don&apos;t have a seller account yet.{" "}
            <Link href="/seller/apply" className="text-brand-600 underline">
              Apply here
            </Link>
            .
          </p>
        )}
      </div>
    );
  }

  if (seller.account_status !== "active") {
    return (
      <div className="container-page py-8">
        <span className="badge-blocked">Account status: {seller.account_status}</span>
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
          <p className="text-xl font-semibold">{balance?.available_usdt ?? "—"} USDT</p>
        </div>
        <div className="card p-4">
          <p className="text-xs text-slate-500">Shop</p>
          <p className="text-xl font-semibold">{seller.shop_name}</p>
        </div>
        <div className="card p-4">
          <p className="text-xs text-slate-500">Status</p>
          <p className="text-xl font-semibold capitalize">{seller.account_status}</p>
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
