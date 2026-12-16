"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { getBrowserSupabase } from "@/lib/supabase/client";

export default function WithdrawalReviewRow({ withdrawal }: { withdrawal: any }) {
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState("");
  const router = useRouter();
  const checksumBlocked = withdrawal.sellers?.address_checksum_status !== "verified";

  async function decide(approve: boolean) {
    setLoading(approve ? "approve" : "reject");
    setError("");
    const supabase = getBrowserSupabase();
    // Calls the real `review_withdrawal` function from
    // database/original/011_business_functions.sql (frozen v2). Per the
    // EIP-55 design (STEP5_F05_EIP55_DESIGN.md), that function is expected
    // to refuse approval when address_checksum_status isn't "verified" —
    // this UI does not pre-empt that by disabling the button, so the
    // admin sees the real server-side refusal if they try anyway.
    const { error } = await supabase.rpc("review_withdrawal", {
      p_withdrawal_id: withdrawal.id,
      p_approve: approve,
    });
    setLoading(null);
    if (error) setError(error.message);
    else router.refresh();
  }

  return (
    <div className="card p-4">
      <div className="flex items-center justify-between">
        <div>
          <p className="font-medium">{withdrawal.sellers?.business_name ?? "Unknown seller"}</p>
          <p className="text-sm text-slate-600">{withdrawal.amount} USDT</p>
        </div>
        {checksumBlocked && <span className="badge-blocked">Address unverified</span>}
      </div>
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
      <div className="mt-3 flex gap-2">
        <button onClick={() => decide(true)} disabled={!!loading} className="btn-primary !py-1.5 !text-xs">
          Approve
        </button>
        <button onClick={() => decide(false)} disabled={!!loading} className="btn-secondary !py-1.5 !text-xs">
          Reject
        </button>
      </div>
    </div>
  );
}
