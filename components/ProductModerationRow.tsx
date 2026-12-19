import type { Product } from "@/lib/types/database";

/**
 * Read-only by the database's own design: the frozen schema grants a
 * product_moderator only `products_moderator_read` (SELECT), and there is
 * no RPC anywhere that moves a product between statuses. A moderator can
 * see what's pending review here, but nothing in this codebase — or in
 * the current database grants — can approve or reject it. See
 * NOT_IMPLEMENTED_YET.md. This is not a missing button; it's a real gap
 * in the frozen SQL that a future, explicitly-authorized migration would
 * need to close.
 */
export default function ProductModerationRow({ product }: { product: Product }) {
  return (
    <div className="card p-4">
      <div className="flex items-center justify-between">
        <p className="font-medium">{product.name}</p>
        <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800">
          {product.status}
        </span>
      </div>
      <p className="text-xs text-slate-500">{product.base_price_usdt} USDT</p>
      <p className="mt-1 text-sm text-slate-600">{product.description}</p>
      {product.moderation_note && (
        <p className="mt-2 text-xs text-slate-500">Note: {product.moderation_note}</p>
      )}
      <p className="mt-3 text-xs text-amber-700">
        No approve/reject action exists yet — the database has no write RPC for
        this (read-only for moderators by design).
      </p>
    </div>
  );
}
