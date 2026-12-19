import ProductCard from "@/components/ProductCard";
import SupabaseGate from "@/components/SupabaseGate";
import { isSupabaseConfigured } from "@/lib/supabase/client";
import { listApprovedProducts } from "@/lib/api/catalog";

export const metadata = { title: "Shop" };

export default async function ShopPage({
  searchParams,
}: {
  searchParams: { q?: string };
}) {
  const connected = isSupabaseConfigured();
  const products = connected ? await safeProducts(searchParams.q) : [];

  return (
    <div className="container-page py-8">
      <h1 className="font-heading mb-6 text-2xl font-bold">Shop</h1>
      <form className="mb-6 max-w-md" action="/shop">
        <input
          type="search"
          name="q"
          defaultValue={searchParams.q}
          placeholder="Search products..."
          className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none"
        />
      </form>
      {connected ? (
        products.length > 0 ? (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
            {products.map((p) => (
              <ProductCard key={p.id} product={p} />
            ))}
          </div>
        ) : (
          <p className="text-sm text-slate-500">No products match your search yet.</p>
        )
      ) : (
        <SupabaseGate feature="Product search and browsing">
          <div />
        </SupabaseGate>
      )}
    </div>
  );
}

async function safeProducts(q?: string) {
  const { data, error } = await listApprovedProducts({ search: q, limit: 48 });
  if (error) return [];
  return data ?? [];
}
