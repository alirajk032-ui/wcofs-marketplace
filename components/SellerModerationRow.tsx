"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { SellerApplicationFull } from "@/lib/types/database";

/**
 * Calls the PROPOSED `decide_seller_application` RPC (Gap 2 in
 * security/design/STEP8_SCHEMA_GAPS_DESIGN.md) via POST
 * /api/admin/applications/decide. This RPC does not exist in the frozen
 * SQL yet — see lib/api/proposed-rpc.ts and NOT_IMPLEMENTED_YET.md.
 * Clicking Approve/Reject here is expected to fail with a 501 and the
 * honest "needs database changes that haven't been authorized yet"
 * message until that design is reviewed, authorized, and actually
 * implemented as real, executed SQL. The design doc also flags an open
 * question — whether this decision should require two-person approval
 * like role grants — that is not resolved by this single-reviewer form.
 */
export default function SellerModerationRow({
  application,
}: {
  application: SellerApplicationFull;
}) {
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [reason, setReason] = useState("");
  const router = useRouter();

  async function decide(decision: "approve" | "reject") {
    setError("");
    if (decision === "reject" && !reason.trim()) {
      setError("A reason is required to reject an application.");
      return;
    }
    setLoading(decision);
    try {
      const res = await fetch("/api/admin/applications/decide", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          applicationId: application.id,
          decision,
          reason: reason.trim() || undefined,
        }),
      });
      const body = await res.json();
      if (!res.ok) {
        setError(body.error ?? "Could not decide on this application.");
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
        <div>
          <p className="font-medium">{application.shop_name}</p>
          <p className="text-xs text-slate-500">
            {application.country_code} &middot; {application.main_category}
          </p>
        </div>
        <span className="rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-medium text-brand-700">
          {application.status}
        </span>
      </div>
      {application.applicant_message && (
        <p className="mt-2 text-sm text-slate-600">{application.applicant_message}</p>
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
        security/design/STEP8_SCHEMA_GAPS_DESIGN.md).
      </p>
    </div>
  );
}
