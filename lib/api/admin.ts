import { getServerSupabase } from "@/lib/supabase/server";
import type { SellerApplicationStatus } from "@/lib/types/database";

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
