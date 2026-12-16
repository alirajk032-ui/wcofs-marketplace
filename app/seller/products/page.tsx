import { isSupabaseConfigured } from "@/lib/supabase/client";
import SupabaseGate from "@/components/SupabaseGate";
import { getCurrentProfile } from "@/lib/api/auth";
import { getServerSupabase } from "@/lib/supabase/server";
import { listSellerProducts } from "@/lib/api/products";
import NewProductForm from "@/components/NewProductForm";

export default async function SellerProductsPage() {
  if (!isSupabaseConfigured()) {
    return (
      <div className="container-page py-8">
        <SupabaseGate feature="Product management">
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

  if (!seller || seller.status !== "active") {
    return (
      <div className="container-page py-8">
        <p className="text-sm text-slate-600">
          You need an active seller account to manage products.
        </p>
      </div>
    );
  }

  const { data: products } = await listSellerProducts(seller.id);

  return (
    <div className="container-page py-8">
      <h1 className="font-heading mb-6 text-2xl font-bold">My products</h1>
      <NewProductForm sellerId={seller.id} />
      <div className="mt-8 space-y-2">
        {(products ?? []).map((p) => (
          <div key={p.id} className="card flex items-center justify-between p-4">
            <div>
              <p className="font-medium">{p.title}</p>
              <p className="text-xs text-slate-500">
                {p.price} {p.currency_code}
              </p>
            </div>
            <div className="text-right">
              <span className="rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-medium text-brand-700">
                {p.status}
              </span>
              {p.status === "rejected" && p.rejection_reason && (
                <p className="mt-1 text-xs text-red-600">{p.rejection_reason}</p>
              )}
            </div>
          </div>
        ))}
        {(!products || products.length === 0) && (
          <p className="text-sm text-slate-500">No products yet.</p>
        )}
      </div>
    </div>
  );
}
