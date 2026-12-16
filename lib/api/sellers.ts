import { getServerSupabase } from "@/lib/supabase/server";

export async function applyAsSeller(input: {
  profile_id: string;
  business_name: string;
}) {
  const supabase = getServerSupabase();
  // New sellers start "pending" and need admin approval before they can
  // list products — matches the original schema's seller_status enum and
  // the F-02 design's "treat seller activation as a privileged action".
  return supabase
    .from("sellers")
    .insert({ ...input, status: "pending" })
    .select()
    .single();
}

export async function getSellerBalance(sellerId: string) {
  const supabase = getServerSupabase();
  // Reads from the `seller_balances` view defined in the original SQL and
  // corrected by PATCH_F01 (still unmerged — see
  // database/patches/README_PATCH_F01.md). Until that patch is reviewed and
  // merged, a balance returned here can be wrong in the specific
  // double-spend race PATCH_F01 fixes; this wrapper does not hide that.
  return supabase.from("seller_balances").select("*").eq("seller_id", sellerId).single();
}

export async function listLedgerEntries(sellerId: string) {
  const supabase = getServerSupabase();
  return supabase
    .from("ledger_entries")
    .select("*")
    .eq("seller_id", sellerId)
    .order("created_at", { ascending: false })
    .limit(100);
}

export async function requestWithdrawal(sellerId: string, amount: string) {
  const supabase = getServerSupabase();
  // Calls the real `request_withdrawal` function from
  // database/original/011_business_functions.sql (frozen v2).
  return supabase.rpc("request_withdrawal", {
    p_seller_id: sellerId,
    p_amount: amount,
  } as never);
}

/**
 * F-02-designed two-person suspend/reinstate. NOT YET EXECUTED (see note in
 * lib/api/products.ts about database/migrations/012). Included so the
 * admin UI is ready the moment that migration is reviewed and applied.
 */
export async function suspendSeller(sellerId: string, reason: string) {
  const supabase = getServerSupabase();
  return supabase.rpc("suspend_seller", {
    p_seller_id: sellerId,
    p_reason: reason,
  } as never);
}

export async function reinstateSeller(sellerId: string) {
  const supabase = getServerSupabase();
  return supabase.rpc("reinstate_seller", { p_seller_id: sellerId } as never);
}
