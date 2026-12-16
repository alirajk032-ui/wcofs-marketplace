import { isSupabaseConfigured } from "@/lib/supabase/client";
import SupabaseGate from "@/components/SupabaseGate";
import AdminGuard from "@/components/AdminGuard";
import { getServerSupabase } from "@/lib/supabase/server";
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
    <AdminGuard>
      <AdminProductsContent />
    </AdminGuard>
  );
}

async function AdminProductsContent() {
  const supabase = getServerSupabase();
  const { data: products } = await supabase
    .from("products")
    .select("*")
    .eq("status", "pending_review")
    .order("created_at", { ascending: false });

  return (
    <div className="container-page py-8">
      <h1 className="font-heading mb-6 text-2xl font-bold">Products awaiting review</h1>
      <div className="space-y-2">
        {(products ?? []).map((product) => (
          <ProductModerationRow key={product.id} product={product} />
        ))}
        {(!products || products.length === 0) && (
          <p className="text-sm text-slate-500">Nothing to review right now.</p>
        )}
      </div>
    </div>
  );
}
