import { getServerSupabase } from "@/lib/supabase/server";
import type { SellerApplicationStatus } from "@/lib/types/database";
import { callProposedRpc, selectFromProposedTable } from "@/lib/api/proposed-rpc";

/** Shape of a row in the PROPOSED `role_grant_requests` table (D-5 in
 * security/design/STEP3_F02_SERVICE_ROLE_DESIGN_v2.md). The table does
 * not exist in the frozen SQL yet — this type describes the design, not
 * an authoritative schema entry (see lib/types/database.ts's own header
 * comment on why speculative shapes are kept out of that file). */
export interface RoleGrantRequestRow {
  id: string;
  user_id: string;
  role: string;
  status: string;
  requested_by?: string | null;
  created_at?: string;
}

/**
 * Calls the real `reviewer_list_seller_applications(p_status)` RPC
 * (seller_reviewer or super_admin only). This is the ONLY way to read
 * seller_applications' internal columns (kyb_reference, decision_reason,
 * decided_by, decided_at) — the table's own RLS only exposes an
 * applicant's own safe columns. There is no corresponding write/decision
 * RPC in the frozen schema (see NOT_IMPLEMENTED_YET.md): this can list
 * applications but nothing in this codebase can approve or reject one.
 */
export async function listSellerApplications(status?: SellerApplicationStatus) {
  const supabase = getServerSupabase();
  return supabase.rpc("reviewer_list_seller_applications", { p_status: status ?? null });
}

/**
 * Pending products, readable by a product_moderator via the real
 * `products_moderator_read` RLS policy — a read-only policy. There is no
 * write RPC to approve/reject a product in the frozen schema; see
 * NOT_IMPLEMENTED_YET.md.
 */
export async function listPendingProducts() {
  const supabase = getServerSupabase();
  return supabase
    .from("products")
    .select(
      "id, seller_id, category_id, name, description, base_price_usdt, listing_currency, listing_amount_minor, stock, status, moderation_note, moderated_at, created_at, updated_at"
    )
    .eq("status", "pending_review")
    .order("created_at", { ascending: false });
}

/** Pending withdrawal requests — finance_reviewer only, via the real RLS
 * on withdrawal_requests (not shown here; relies on the server client's
 * session). review_withdrawal() (lib/api/sellers.ts) is the real,
 * working decision RPC for these. */
export async function listPendingWithdrawals() {
  const supabase = getServerSupabase();
  return supabase
    .from("withdrawal_requests")
    .select("*, sellers(shop_name)")
    .eq("status", "pending_review")
    .order("created_at", { ascending: true });
}

export async function listRecentOrders(limit = 50) {
  const supabase = getServerSupabase();
  return supabase
    .from("orders")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(limit);
}

/**
 * Lists admin_roles rows. The table itself is service_role-only for
 * writes, but its RLS read policy is `user_id = auth.uid() OR
 * has_role('super_admin')` — evaluated per row, so a caller who holds
 * super_admin sees every row, not just their own. There is no RPC in the
 * frozen schema to grant or revoke a role (see NOT_IMPLEMENTED_YET.md):
 * this is read-only, by the database's own design, not a shortcut taken
 * here.
 */
export async function listAdminRoles() {
  const supabase = getServerSupabase();
  return supabase
    .from("admin_roles")
    .select("*")
    .order("granted_at", { ascending: false });
}

/** Pending/under-review seller applications, via the real
 * `reviewer_list_seller_applications` RPC (seller_reviewer/super_admin
 * only). Narrows to the two open statuses for the moderation queue. */
export async function listOpenSellerApplications() {
  const supabase = getServerSupabase();
  const { data, error } = await supabase.rpc("reviewer_list_seller_applications", {
    p_status: null,
  });
  if (error) return { data: null, error };
  return {
    data: data.filter((a) => a.status === "submitted" || a.status === "under_review"),
    error: null,
  };
}

/**
 * Calls the PROPOSED `approve_product` / `reject_product` RPCs designed
 * in security/design/STEP3_F02_SERVICE_ROLE_DESIGN_v2.md (D-4). Not yet
 * implemented in the frozen SQL — see lib/api/proposed-rpc.ts. `reason`
 * is required by the design when `decision === "reject"`; this function
 * does not enforce that client-side beyond passing it through, since the
 * real enforcement will live in the (not yet written) SQL function.
 */
export async function decideProduct(
  productId: string,
  decision: "approve" | "reject",
  reason?: string
) {
  const supabase = getServerSupabase();
  const fn = decision === "approve" ? "approve_product" : "reject_product";
  return callProposedRpc(supabase, fn, {
    p_product_id: productId,
    ...(reason ? { p_reason: reason } : {}),
  });
}

/**
 * Calls the PROPOSED `decide_seller_application(p_application_id,
 * p_decision, p_reason)` RPC designed in
 * security/design/STEP8_SCHEMA_GAPS_DESIGN.md (Gap 2). Not yet
 * implemented in the frozen SQL — see lib/api/proposed-rpc.ts. That
 * design document flags, as an explicit open question, whether this
 * decision should require two-person approval like role grants; this
 * function calls the single-reviewer shape described there (following
 * the precedent of the real, live `review_withdrawal` RPC) and is NOT a
 * decision that a two-person flow is unnecessary — see the design doc.
 */
export async function decideSellerApplication(
  applicationId: string,
  decision: "approve" | "reject",
  reason?: string
) {
  const supabase = getServerSupabase();
  return callProposedRpc(supabase, "decide_seller_application", {
    p_application_id: applicationId,
    p_decision: decision,
    p_reason: reason ?? null,
  });
}

/**
 * Calls the PROPOSED `request_role_grant(p_user_id, p_role)` RPC
 * designed in security/design/STEP3_F02_SERVICE_ROLE_DESIGN_v2.md (D-5)
 * and re-confirmed in STEP8_SCHEMA_GAPS_DESIGN.md (Gap 3). Not yet
 * implemented in the frozen SQL — see lib/api/proposed-rpc.ts. This is
 * the first step of the two-person flow: it only records a pending
 * request in the (also not-yet-existing) role_grant_requests table and
 * grants nothing by itself.
 */
export async function requestRoleGrant(userId: string, role: string) {
  const supabase = getServerSupabase();
  return callProposedRpc(supabase, "request_role_grant", {
    p_user_id: userId,
    p_role: role,
  });
}

/**
 * Calls the PROPOSED `approve_role_grant(p_request_id, p_decision,
 * p_note)` RPC designed alongside request_role_grant above. The design
 * requires the approver to be a different person than the requester
 * (no self-approval) and, on approve, writes the real admin_roles row
 * (user_id, role, granted_by, granted_at) once implemented. Not yet
 * implemented in the frozen SQL — see lib/api/proposed-rpc.ts.
 */
export async function approveRoleGrant(
  requestId: string,
  decision: "approve" | "reject",
  note?: string
) {
  const supabase = getServerSupabase();
  return callProposedRpc(supabase, "approve_role_grant", {
    p_request_id: requestId,
    p_decision: decision,
    p_note: note ?? null,
  });
}

/**
 * Lists pending role_grant_requests rows, via the PROPOSED
 * role_grant_requests table (security/design/STEP3_F02_SERVICE_ROLE_DESIGN_v2.md,
 * D-5). That table does not exist in the frozen SQL yet — this call
 * will fail with a "relation does not exist" style error
 * (lib/api/proposed-rpc.ts's isMissingSchemaError) until it is
 * authorized and created.
 */
export async function listRoleGrantRequests() {
  const supabase = getServerSupabase();
  return selectFromProposedTable<RoleGrantRequestRow[]>(
    supabase,
    "role_grant_requests",
    "*",
    (query) => query.eq("status", "pending").order("created_at", { ascending: false })
  );
}
