import Link from "next/link";
import type { Product } from "@/lib/types/database";

export default function ProductCard({ product }: { product: Pick<Product, "id" | "name" | "base_price_usdt"> }) {
  return (
    <Link href={`/product/${product.id}`} className="card flex flex-col overflow-hidden transition hover:shadow-md">
      <div className="flex aspect-square items-center justify-center bg-brand-50 text-brand-300">
        <span className="text-xs">No image yet</span>
      </div>
      <div className="flex flex-1 flex-col gap-1 p-3">
        <h3 className="line-clamp-2 text-sm font-medium text-slate-900">{product.name}</h3>
        <p className="mt-auto text-sm font-semibold text-brand-600">
          {product.base_price_usdt} USDT
        </p>
      </div>
    </Link>
  );
}
