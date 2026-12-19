import { isSupabaseConfigured } from "@/lib/supabase/client";
import SupabaseGate from "@/components/SupabaseGate";
import AdminGuard from "@/components/AdminGuard";
import { listPendingProducts } from "@/lib/api/admin";
import ProductModerationRow from "@/components/ProductModerationRow";

export default async function AdminProductsPage() {
  if (!isSupabaseConfigured()) {
    return (
      <div className="container-page py-8">
        <SupabaseGate feature="Product moderation">
          <div />
        </SupabaseGate>
      </div>
    );
  }
  return (
    <AdminGuard require="product_moderator">
      <AdminProductsContent />
    </AdminGuard>
  );
}

async function AdminProductsContent() {
  const { data: products } = await listPendingProducts();

  return (
    <div className="container-page py-8">
      <h1 className="font-heading mb-2 text-2xl font-bold">Products awaiting review</h1>
      <p className="mb-6 max-w-xl text-sm text-slate-600">
        Read-only: the frozen schema grants a product moderator SELECT only
        (<code>products_moderator_read</code>) — there is no approve/reject
        RPC yet. See <code>NOT_IMPLEMENTED_YET.md</code>.
      </p>
      <div className="space-y-2">
        {(products ?? []).map((product) => (
          <ProductModerationRow key={product.id} product={product} />
        ))}
        {(!products || products.length === 0) && (
          <p className="text-sm text-slate-500">Nothing pending review right now.</p>
        )}
      </div>
    </div>
  );
}
