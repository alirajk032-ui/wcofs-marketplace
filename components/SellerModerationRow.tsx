"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { getBrowserSupabase } from "@/lib/supabase/client";
import type { Seller } from "@/lib/types/database";

export default function SellerModerationRow({ seller }: { seller: Seller }) {
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState("");
  const router = useRouter();

  async function approve() {
    setLoading("approve");
    setError("");
    const supabase = getBrowserSupabase();
    // Initial seller approval (pending -> active) is a direct admin write
    // under RLS, not one of the two-person-approval flows in the F-02
    // design (those cover suspend/reinstate, ledger adjustments, product
    // moderation and role grants specifically).
    const { error } = await supabase
      .from("sellers")
      .update({ status: "active" })
      .eq("id", seller.id);
    setLoading(null);
    if (error) setError(error.message);
    else router.refresh();
  }

  async function reject() {
    setLoading("reject");
    setError("");
    const supabase = getBrowserSupabase();
    const { error } = await supabase
      .from("sellers")
      .update({ status: "rejected" })
      .eq("id", seller.id);
    setLoading(null);
    if (error) setError(error.message);
    else router.refresh();
  }

  async function suspend() {
    const reason = window.prompt("Reason for suspension (required):");
    if (!reason) return;
    setLoading("suspend");
    setError("");
    const supabase = getBrowserSupabase();
    // Uses the F-02-designed two-person-approval `suspend_seller` function
    // (security/design/STEP3_F02_SERVICE_ROLE_DESIGN_v2.md). NOT YET
    // EXECUTED — drafted in database/migrations/012_f02_service_role_hardening.sql,
    // which has not been applied anywhere. This call will fail with
    // "function suspend_seller does not exist" until that migration is
    // reviewed and run.
    const { error } = await supabase.rpc("suspend_seller", {
      p_seller_id: seller.id,
      p_reason: reason,
    });
    setLoading(null);
    if (error) setError(error.message);
    else router.refresh();
  }

  return (
    <div className="card p-4">
      <div className="flex items-center justify-between">
        <div>
          <p className="font-medium">{seller.business_name}</p>
          <p className="text-xs text-slate-500">
            Applied {new Date(seller.created_at).toLocaleString()}
          </p>
        </div>
        <span className="rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-medium text-brand-700">
          {seller.status}
        </span>
      </div>
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
      <div className="mt-3 flex gap-2">
        {seller.status === "pending" && (
          <>
            <button onClick={approve} disabled={!!loading} className="btn-primary !py-1.5 !text-xs">
              Approve
            </button>
            <button onClick={reject} disabled={!!loading} className="btn-secondary !py-1.5 !text-xs">
              Reject
            </button>
          </>
        )}
        {seller.status === "active" && (
          <button onClick={suspend} disabled={!!loading} className="btn-secondary !py-1.5 !text-xs">
            Suspend (requires migration 012)
          </button>
        )}
      </div>
    </div>
  );
}
