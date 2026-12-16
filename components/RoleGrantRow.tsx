"use client";

import { useState } from "react";
import { getBrowserSupabase } from "@/lib/supabase/client";
import type { Profile } from "@/lib/types/database";

const ASSIGNABLE_ROLES = ["buyer", "seller", "admin", "reviewer"] as const;

/**
 * Submits a role-change request via the F-02-designed
 * request_role_grant() function. It does NOT change the role directly —
 * a second admin must call approve_role_grant() separately (not built as
 * UI yet; there is no second-admin review list page in this stage). This
 * is intentionally a one-sided form rather than a fake instant role
 * change, matching how the function is designed to work.
 */
export default function RoleGrantRow({ profile }: { profile: Profile }) {
  const [role, setRole] = useState<string>(profile.role);
  const [status, setStatus] = useState<"idle" | "submitting" | "done" | "error">("idle");
  const [error, setError] = useState("");

  async function submitRequest() {
    if (role === profile.role) return;
    setStatus("submitting");
    setError("");
    const supabase = getBrowserSupabase();
    const { error } = await supabase.rpc("request_role_grant", {
      p_target_profile_id: profile.id,
      p_requested_role: role,
    });
    if (error) {
      setError(error.message);
      setStatus("error");
      return;
    }
    setStatus("done");
  }

  return (
    <div className="card flex items-center justify-between p-4">
      <div>
        <p className="font-medium">{profile.display_name ?? profile.id.slice(0, 8)}</p>
        <p className="text-xs text-slate-500">Current role: {profile.role}</p>
      </div>
      <div className="flex items-center gap-2">
        <select
          value={role}
          onChange={(e) => setRole(e.target.value)}
          className="rounded-md border border-slate-300 px-2 py-1 text-sm"
        >
          {ASSIGNABLE_ROLES.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
        <button
          onClick={submitRequest}
          disabled={role === profile.role || status === "submitting"}
          className="btn-secondary !py-1.5 !text-xs"
        >
          {status === "done" ? "Requested" : "Request change (needs migration 012)"}
        </button>
      </div>
      {error && <p className="text-xs text-red-600">{error}</p>}
    </div>
  );
}
