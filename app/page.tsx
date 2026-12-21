import Link from "next/link";
import ProductCard from "@/components/ProductCard";
import SupabaseGate from "@/components/SupabaseGate";
import { isSupabaseConfigured } from "@/lib/supabase/client";
import { listApprovedProducts } from "@/lib/api/catalog";

export default async function HomePage() {
  const connected = isSupabaseConfigured();
  const products = connected ? await safeProducts() : [];

  return (
    <div>
      <section className="bg-brand-500">
        <div className="container-page flex flex-col items-start gap-4 py-16 text-white sm:py-24">
          <h1 className="font-heading text-3xl font-bold sm:text-5xl">
            World Class Online Free Shop
          </h1>
          <p className="max-w-xl text-brand-50">
            A marketplace built for buyers and sellers who want a simple,
            transparent way to trade — no listing fees to join.
          </p>
          <div className="flex gap-3">
            <Link href="/shop" className="btn-primary bg-white !text-brand-600 hover:bg-brand-50">
              Browse products
            </Link>
            <Link href="/seller/apply" className="btn-secondary border-white !text-white hover:bg-brand-600">
              Become a seller
            </Link>
          </div>
        </div>
      </section>

      <section className="container-page py-12">
        <h2 className="font-heading mb-6 text-xl font-bold text-slate-900">Recently listed</h2>
        {connected ? (
          products.length > 0 ? (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
              {products.map((p) => (
                <ProductCard key={p.id} product={p} />
              ))}
            </div>
          ) : (
            <p className="text-sm text-slate-500">
              No active products yet. Approved sellers&apos; listings will appear here.
            </p>
          )
        ) : (
          <SupabaseGate feature="The product catalog">
            <div />
          </SupabaseGate>
        )}
      </section>
    </div>
  );
}

async function safeProducts() {
  const { data, error } = await listApprovedProducts({ limit: 8 });
  if (error) return [];
  return data ?? [];
}
