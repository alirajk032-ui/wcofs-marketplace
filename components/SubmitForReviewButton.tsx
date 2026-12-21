"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/**
 * Calls the PROPOSED `submit_product_for_review` RPC (Gap 1 in
 * security/design/STEP8_SCHEMA_GAPS_DESIGN.md) via POST
 * /api/products/submit-for-review. This RPC does not exist in the frozen
 * SQL yet — see lib/api/proposed-rpc.ts and NOT_IMPLEMENTED_YET.md.
 * Clicking this button is expected to fail with a 501 and the honest
 * "needs database changes that haven't been authorized yet" message
 * until that design is reviewed, authorized, and actually implemented as
 * real, executed SQL.
 */
export default function SubmitForReviewButton({ productId }: { productId: string }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const router = useRouter();

  async function submit() {
    setError("");
    setLoading(true);
    try {
      const res = await fetch("/api/products/submit-for-review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productId }),
      });
      const body = await res.json();
      if (!res.ok) {
        setError(body.error ?? "Could not submit this product for review.");
        return;
      }
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mt-1 text-right">
      <button onClick={submit} disabled={loading} className="btn-secondary !py-1 !text-xs">
        {loading ? "Submitting..." : "Submit for review"}
      </button>
      {error && <p className="mt-1 max-w-[16rem] text-xs text-red-600">{error}</p>}
    </div>
  );
}
