import { isSupabaseConfigured } from "@/lib/supabase/client";
import SupabaseGate from "@/components/SupabaseGate";
import { getCurrentProfile } from "@/lib/api/auth";
import { getMySeller } from "@/lib/api/sellers";
import { listSellerProducts } from "@/lib/api/products";
import { listCategories } from "@/lib/api/catalog";
import NewProductForm from "@/components/NewProductForm";
import SubmitForReviewButton from "@/components/SubmitForReviewButton";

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

  const { data: seller } = await getMySeller(profile.id);
  if (!seller || seller.account_status !== "active") {
    return (
      <div className="container-page py-8">
        <p className="text-sm text-slate-600">
          You need an active seller account to manage products.
        </p>
      </div>
    );
  }

  const [{ data: products }, { data: categories }] = await Promise.all([
    listSellerProducts(seller.id),
    listCategories(),
  ]);

  return (
    <div className="container-page py-8">
      <h1 className="font-heading mb-6 text-2xl font-bold">My products</h1>
      <NewProductForm sellerId={seller.id} categories={categories ?? []} />
      <div className="mt-8 space-y-2">
        {(products ?? []).map((p) => (
          <div key={p.id} className="card flex items-center justify-between p-4">
            <div>
              <p className="font-medium">{p.name}</p>
              <p className="text-xs text-slate-500">{p.base_price_usdt} USDT</p>
            </div>
            <div className="text-right">
              <span className="rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-medium text-brand-700">
                {p.status}
              </span>
              {p.status === "rejected" && p.moderation_note && (
                <p className="mt-1 text-xs text-red-600">{p.moderation_note}</p>
              )}
              {p.status === "draft" && <SubmitForReviewButton productId={p.id} />}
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
