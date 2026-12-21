"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { Product } from "@/lib/types/database";

/**
 * Calls the PROPOSED `approve_product` / `reject_product` RPCs (D-4 in
 * security/design/STEP3_F02_SERVICE_ROLE_DESIGN_v2.md) via POST
 * /api/admin/products/decide. Neither RPC exists in the frozen SQL yet —
 * see lib/api/proposed-rpc.ts and NOT_IMPLEMENTED_YET.md. Clicking
 * Approve/Reject here is expected to fail with a 501 and the honest
 * "needs database changes that haven't been authorized yet" message
 * until that design is reviewed, authorized, and actually implemented as
 * real, executed SQL. This is not a working moderation action today; it
 * is the interface for one, built ahead of the database change it needs.
 */
export default function ProductModerationRow({ product }: { product: Product }) {
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [reason, setReason] = useState("");
  const router = useRouter();

  async function decide(decision: "approve" | "reject") {
    setError("");
    if (decision === "reject" && !reason.trim()) {
      setError("A reason is required to reject a product.");
      return;
    }
    setLoading(decision);
    try {
      const res = await fetch("/api/admin/products/decide", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productId: product.id,
          decision,
          reason: reason.trim() || undefined,
        }),
      });
      const body = await res.json();
      if (!res.ok) {
        setError(body.error ?? "Could not decide on this product.");
        return;
      }
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setLoading(null);
    }
  }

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

      <input
        placeholder="Reason (required to reject)"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        className="mt-3 w-full rounded-md border border-slate-300 px-2 py-1 text-xs"
      />

      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}

      <div className="mt-2 flex gap-2">
        <button
          onClick={() => decide("approve")}
          disabled={!!loading}
          className="btn-primary !py-1.5 !text-xs"
        >
          {loading === "approve" ? "Approving..." : "Approve"}
        </button>
        <button
          onClick={() => decide("reject")}
          disabled={!!loading}
          className="btn-secondary !py-1.5 !text-xs"
        >
          {loading === "reject" ? "Rejecting..." : "Reject"}
        </button>
      </div>
      <p className="mt-2 text-xs text-amber-700">
        Approve/Reject call a proposed database function that has not been
        authorized or implemented yet — this will fail until it is (see
        security/design/STEP3_F02_SERVICE_ROLE_DESIGN_v2.md).
      </p>
    </div>
  );
}
