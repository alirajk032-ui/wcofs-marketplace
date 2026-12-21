"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { RoleGrantRequestRow } from "@/lib/api/admin";

/** Must match the real admin_roles CHECK allowlist (line 94-102 of
 * database/original/wcofs_combined_001_009.sql): 'super_admin',
 * 'seller_reviewer', 'product_moderator', 'finance_reviewer', 'support'. */
const ADMIN_ROLES = [
  "super_admin",
  "seller_reviewer",
  "product_moderator",
  "finance_reviewer",
  "support",
] as const;

/**
 * Request + approval UI for the PROPOSED two-person role grant flow (D-5
 * in security/design/STEP3_F02_SERVICE_ROLE_DESIGN_v2.md, re-confirmed as
 * Gap 3 in STEP8_SCHEMA_GAPS_DESIGN.md): `request_role_grant` /
 * `approve_role_grant` RPCs and a `role_grant_requests` table. None of
 * these exist in the frozen SQL yet — see lib/api/proposed-rpc.ts and
 * NOT_IMPLEMENTED_YET.md. Submitting a request or approving/rejecting one
 * here is expected to fail with a 501 and the honest "needs database
 * changes that haven't been authorized yet" message until that design is
 * reviewed, authorized, and actually implemented as real, executed SQL.
 * The design requires a different person to approve than the one who
 * requested (no self-approval) — this UI does not and cannot enforce
 * that client-side; the database is the real authority once it exists.
 */
export default function RoleGrantRequestPanel({
  pendingRequests,
}: {
  pendingRequests: RoleGrantRequestRow[];
}) {
  const [userId, setUserId] = useState("");
  const [role, setRole] = useState<string>(ADMIN_ROLES[0]);
  const [requesting, setRequesting] = useState(false);
  const [requestError, setRequestError] = useState("");

  const [decidingId, setDecidingId] = useState<string | null>(null);
  const [decideError, setDecideError] = useState("");
  const [notes, setNotes] = useState<Record<string, string>>({});

  const router = useRouter();

  async function submitRequest() {
    setRequestError("");
    if (!userId.trim()) {
      setRequestError("A user id is required.");
      return;
    }
    setRequesting(true);
    try {
      const res = await fetch("/api/admin/roles/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: userId.trim(), role }),
      });
      const body = await res.json();
      if (!res.ok) {
        setRequestError(body.error ?? "Could not request this role grant.");
        return;
      }
      setUserId("");
      router.refresh();
    } catch {
      setRequestError("Network error. Please try again.");
    } finally {
      setRequesting(false);
    }
  }

  async function decide(requestId: string, decision: "approve" | "reject") {
    setDecideError("");
    setDecidingId(requestId);
    try {
      const res = await fetch("/api/admin/roles/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestId,
          decision,
          note: notes[requestId]?.trim() || undefined,
        }),
      });
      const body = await res.json();
      if (!res.ok) {
        setDecideError(body.error ?? "Could not decide on this role grant request.");
        return;
      }
      router.refresh();
    } catch {
      setDecideError("Network error. Please try again.");
    } finally {
      setDecidingId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="card space-y-2 p-4">
        <h2 className="font-heading text-sm font-semibold">Request a role grant</h2>
        <p className="text-xs text-slate-500">
          Step 1 of the two-person flow: records a pending request. A
          different person must approve it before any role is actually
          granted (and only once the backing SQL exists).
        </p>
        <input
          placeholder="User id (uuid)"
          value={userId}
          onChange={(e) => setUserId(e.target.value)}
          className="w-full rounded-md border border-slate-300 px-2 py-1 text-xs"
        />
        <select
          value={role}
          onChange={(e) => setRole(e.target.value)}
          className="w-full rounded-md border border-slate-300 px-2 py-1 text-xs"
        >
          {ADMIN_ROLES.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
        {requestError && <p className="text-sm text-red-600">{requestError}</p>}
        <button
          onClick={submitRequest}
          disabled={requesting}
          className="btn-primary !py-1.5 !text-xs"
        >
          {requesting ? "Requesting..." : "Request grant"}
        </button>
        <p className="text-xs text-amber-700">
          Calls a proposed database function that has not been authorized or
          implemented yet — this will fail until it is (see
          security/design/STEP3_F02_SERVICE_ROLE_DESIGN_v2.md).
        </p>
      </div>

      <div className="card space-y-2 p-4">
        <h2 className="font-heading text-sm font-semibold">Pending role grant requests</h2>
        {decideError && <p className="text-sm text-red-600">{decideError}</p>}
        {pendingRequests.length === 0 && (
          <p className="text-sm text-slate-500">
            None listed — either there are no pending requests, or (more
            likely right now) the <code>role_grant_requests</code> table
            does not exist yet.
          </p>
        )}
        <div className="space-y-2">
          {pendingRequests.map((req) => (
            <div key={req.id} className="rounded-md border border-slate-200 p-3">
              <div className="flex items-center justify-between">
                <p className="text-sm">
                  <span className="font-medium">{req.user_id}</span> &rarr; {req.role}
                </p>
                <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs text-amber-800">
                  {req.status}
                </span>
              </div>
              <input
                placeholder="Note (optional)"
                value={notes[req.id] ?? ""}
                onChange={(e) => setNotes((n) => ({ ...n, [req.id]: e.target.value }))}
                className="mt-2 w-full rounded-md border border-slate-300 px-2 py-1 text-xs"
              />
              <div className="mt-2 flex gap-2">
                <button
                  onClick={() => decide(req.id, "approve")}
                  disabled={!!decidingId}
                  className="btn-primary !py-1.5 !text-xs"
                >
                  {decidingId === req.id ? "Approving..." : "Approve"}
                </button>
                <button
                  onClick={() => decide(req.id, "reject")}
                  disabled={!!decidingId}
                  className="btn-secondary !py-1.5 !text-xs"
                >
                  {decidingId === req.id ? "Rejecting..." : "Reject"}
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
