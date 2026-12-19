import { notFound } from "next/navigation";
import { isSupabaseConfigured } from "@/lib/supabase/client";
import SupabaseGate from "@/components/SupabaseGate";
import { getProduct } from "@/lib/api/catalog";
import AddToCartButton from "@/components/AddToCartButton";

export default async function ProductPage({ params }: { params: { id: string } }) {
  const connected = isSupabaseConfigured();

  if (!connected) {
    return (
      <div className="container-page py-8">
        <SupabaseGate feature="This product page">
          <div />
        </SupabaseGate>
      </div>
    );
  }

  const { data: product, error } = await getProduct(params.id);
  if (error || !product) notFound();

  return (
    <div className="container-page grid gap-8 py-8 sm:grid-cols-2">
      <div className="flex aspect-square items-center justify-center rounded-lg bg-brand-50 text-brand-300">
        No image yet
      </div>
      <div>
        <h1 className="font-heading text-2xl font-bold text-slate-900">{product.name}</h1>
        <p className="mt-2 text-xl font-semibold text-brand-600">{product.base_price_usdt} USDT</p>
        {product.status !== "approved" && (
          <span className="badge-blocked mt-2 inline-block">Status: {product.status}</span>
        )}
        <p className="mt-4 whitespace-pre-line text-sm text-slate-600">{product.description}</p>
        {product.moderation_note && (
          <p className="mt-2 text-xs text-amber-700">Moderator note: {product.moderation_note}</p>
        )}
        <div className="mt-6">
          {product.status === "approved" ? (
            <AddToCartButton product={product} />
          ) : (
            <p className="text-sm text-slate-500">Not available for purchase.</p>
          )}
        </div>
      </div>
    </div>
  );
}
