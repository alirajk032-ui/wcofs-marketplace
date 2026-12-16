"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { approveProduct, rejectProduct } from "@/lib/api/products";
import type { Product } from "@/lib/types/database";

/**
 * Calls the F-02-designed `approve_product` / `reject_product` functions,
 * which enforce "no self-approval" (an admin cannot approve a product
 * belonging to a seller account they themselves control) at the database
 * level. NOT YET EXECUTED — see database/migrations/012_f02_service_role_hardening.sql.
 * These buttons will fail with "function ... does not exist" against a
 * live database until that migration is reviewed and applied; they are
 * real calls to the designed contract, not a mock.
 */
export default function ProductModerationRow({ product }: { product: Product }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const router = useRouter();

  async function handleApprove() {
    setLoading(true);
    setError("");
    const { error } = await approveProduct(product.id);
    setLoading(false);
    if (error) setError(error.message);
    else router.refresh();
  }

  async function handleReject() {
    const reason = window.prompt("Reason for rejection (required):");
    if (!reason) return;
    setLoading(true);
    setError("");
    const { error } = await rejectProduct(product.id, reason);
    setLoading(false);
    if (error) setError(error.message);
    else router.refresh();
  }

  return (
    <div className="card p-4">
      <p className="font-medium">{product.title}</p>
      <p className="text-xs text-slate-500">
        {product.price} {product.currency_code}
      </p>
      <p className="mt-1 text-sm text-slate-600">{product.description}</p>
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
      <div className="mt-3 flex gap-2">
        <button onClick={handleApprove} disabled={loading} className="btn-primary !py-1.5 !text-xs">
          Approve (requires migration 012)
        </button>
        <button onClick={handleReject} disabled={loading} className="btn-secondary !py-1.5 !text-xs">
          Reject (requires migration 012)
        </button>
      </div>
    </div>
  );
}
