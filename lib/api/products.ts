import { getServerSupabase } from "@/lib/supabase/server";

/** Public catalog read: only `status = 'active'` products, as RLS on the
 * frozen schema already restricts (this query doesn't re-implement that
 * check, it relies on it — see database/original for the policy). */
export async function listActiveProducts(opts?: { search?: string; limit?: number }) {
  const supabase = getServerSupabase();
  let query = supabase
    .from("products")
    .select("*")
    .eq("status", "active")
    .order("created_at", { ascending: false })
    .limit(opts?.limit ?? 24);

  if (opts?.search) {
    query = query.ilike("title", `%${opts.search}%`);
  }
  return query;
}

export async function getProduct(id: string) {
  const supabase = getServerSupabase();
  return supabase.from("products").select("*").eq("id", id).single();
}

/** Seller's own products, any status — RLS restricts this to rows the
 * caller's seller_id owns. */
export async function listSellerProducts(sellerId: string) {
  const supabase = getServerSupabase();
  return supabase
    .from("products")
    .select("*")
    .eq("seller_id", sellerId)
    .order("created_at", { ascending: false });
}

export async function createProduct(input: {
  seller_id: string;
  title: string;
  description: string;
  price: string;
  currency_code: string;
}) {
  const supabase = getServerSupabase();
  // New products land in "pending_review" per the F-02 moderation design
  // (security/design/STEP3_F02_SERVICE_ROLE_DESIGN_v2.md) — a seller can
  // never self-publish directly to "active".
  return supabase
    .from("products")
    .insert({ ...input, status: "pending_review" })
    .select()
    .single();
}

/**
 * Wraps the F-02-designed `approve_product` / `reject_product` functions
 * (security/design/STEP3_F02_SERVICE_ROLE_DESIGN_v2.md section on product
 * moderation). THESE SQL FUNCTIONS DO NOT EXIST YET — they are drafted in
 * database/migrations/012_f02_service_role_hardening.sql but that file has
 * not been executed anywhere, per the owner's explicit "no SQL execution"
 * rule. Calling this against a live Supabase project today would fail with
 * "function approve_product does not exist" until that migration is
 * reviewed, approved, and actually run. It is included now so the admin UI
 * has a real, correctly-shaped call site to wire up the moment that
 * happens, instead of a second round of guessing the contract later.
 */
export async function approveProduct(productId: string) {
  const supabase = getServerSupabase();
  return supabase.rpc("approve_product", { p_product_id: productId } as never);
}

export async function rejectProduct(productId: string, reason: string) {
  const supabase = getServerSupabase();
  return supabase.rpc("reject_product", {
    p_product_id: productId,
    p_reason: reason,
  } as never);
}
