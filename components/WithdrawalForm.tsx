"use client";

import { useState } from "react";
import { getBrowserSupabase } from "@/lib/supabase/client";
import { useRouter } from "next/navigation";

export default function WithdrawalForm({ sellerId }: { sellerId: string }) {
  const [amount, setAmount] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const router = useRouter();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      const supabase = getBrowserSupabase();
      // Calls the real `request_withdrawal` function from
      // database/original/011_business_functions.sql (frozen v2). This is
      // not a fake button: it submits a real withdrawal_requests row that
      // an admin must review via `review_withdrawal` before any payout is
      // actually sent, and payout itself needs a connected payment
      // provider (Rule 8) which does not exist yet.
      const { error } = await supabase.rpc("request_withdrawal", {
        p_seller_id: sellerId,
        p_amount: amount,
      });
      if (error) {
        setError(error.message);
        return;
      }
      setAmount("");
      router.refresh();
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="card flex items-end gap-3 p-4">
      <div className="flex-1">
        <label className="mb-1 block text-sm font-medium">Withdraw amount (USDT)</label>
        <input
          required
          type="number"
          step="0.000001"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
        />
      </div>
      <button type="submit" disabled={loading} className="btn-primary">
        {loading ? "Requesting..." : "Request withdrawal"}
      </button>
      {error && <p className="text-sm text-red-600">{error}</p>}
    </form>
  );
}
