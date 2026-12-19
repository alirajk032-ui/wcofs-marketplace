"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

interface WithdrawalRow {
  id: string;
  reference: string;
  method: "usdt" | "local";
  amount_usdt: string | number;
  fee_usdt: string | number;
  net_usdt: string | number;
  network: "TRC20" | "BEP20" | "ERC20" | null;
  destination_address: string | null;
  currency: string | null;
  local_amount_minor: number | null;
  status: string;
  sellers?: { shop_name: string } | null;
}

/**
 * Calls the real `review_withdrawal(p_withdrawal_id, p_decision, p_note,
 * p_completion_reference)` RPC (database/original/011_business_functions.sql,
 * frozen) via POST /api/withdrawals/review, which wraps
 * lib/api/sellers.ts:reviewWithdrawal() server-side (this is a client
 * component and cannot import that module directly — it pulls in
 * "server-only" / next/headers via lib/supabase/server.ts). Decision is one of
 * 'approve' | 'reject' | 'complete' — not a boolean. The database itself
 * enforces: reject requires a note, complete requires a completion
 * reference, and a finance_reviewer cannot review a withdrawal from their
 * own seller account. This UI mirrors those requirements client-side for a
 * clear error message, but the database is the real authority — a call
 * that's missing something required, or not permitted, is refused there
 * regardless of what this form allows through.
 *
 * Note: the database does NOT verify the EIP-55 checksum on BEP20/ERC20
 * addresses (see lib/eip55.ts) — that was already checked when the seller
 * submitted the request (lib/api/sellers.ts:requestWithdrawal). This review
 * step only approves/rejects/completes; it does not re-run that check.
 */
export default function WithdrawalReviewRow({ withdrawal }: { withdrawal: WithdrawalRow }) {
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [completionReference, setCompletionReference] = useState("");
  const router = useRouter();

  async function decide(decision: "approve" | "reject" | "complete") {
    setError("");
    if (decision === "reject" && !note.trim()) {
      setError("A note is required to reject a withdrawal.");
      return;
    }
    if (decision === "complete" && !completionReference.trim()) {
      setError("A completion reference is required to mark this complete.");
      return;
    }
    setLoading(decision);
    try {
      const res = await fetch("/api/withdrawals/review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          withdrawalId: withdrawal.id,
          decision,
          note: note.trim() || undefined,
          completionReference: completionReference.trim() || undefined,
        }),
      });
      const body = await res.json();
      if (!res.ok) {
        setError(body.error ?? "Could not review withdrawal.");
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
    <div className="card space-y-2 p-4">
      <div className="flex items-center justify-between">
        <div>
          <p className="font-medium">{withdrawal.sellers?.shop_name ?? "Unknown seller"}</p>
          <p className="text-xs text-slate-500">{withdrawal.reference}</p>
        </div>
        <span className="badge-blocked">{withdrawal.status}</span>
      </div>

      <div className="text-sm text-slate-600">
        <p>
          {withdrawal.amount_usdt} USDT requested &middot; fee {withdrawal.fee_usdt} &middot; net{" "}
          {withdrawal.net_usdt}
        </p>
        {withdrawal.method === "usdt" ? (
          <p className="break-all font-mono text-xs">
            {withdrawal.network}: {withdrawal.destination_address}
          </p>
        ) : (
          <p className="text-xs">
            Local payout &middot; {withdrawal.currency} {withdrawal.local_amount_minor} (minor units)
          </p>
        )}
      </div>

      <input
        placeholder="Note (required to reject)"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        className="w-full rounded-md border border-slate-300 px-2 py-1 text-xs"
      />
      <input
        placeholder="Completion reference (required to complete)"
        value={completionReference}
        onChange={(e) => setCompletionReference(e.target.value)}
        className="w-full rounded-md border border-slate-300 px-2 py-1 text-xs"
      />

      {error && <p className="text-sm text-red-600">{error}</p>}

      <div className="flex gap-2">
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
        <button
          onClick={() => decide("complete")}
          disabled={!!loading}
          className="btn-secondary !py-1.5 !text-xs"
        >
          {loading === "complete" ? "Completing..." : "Mark complete"}
        </button>
      </div>
    </div>
  );
}
