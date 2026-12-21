import { getServerSupabase } from "@/lib/supabase/server";
import { callProposedRpc } from "@/lib/api/proposed-rpc";

/** Seller's own products, any status — RLS (`products_seller_read_own`)
 * restricts this to rows the caller's own seller_id owns. */
export async function listSellerProducts(sellerId: string) {
  const supabase = getServerSupabase();
  return supabase
    .from("products")
    .select(
      "id, seller_id, category_id, name, description, base_price_usdt, listing_currency, listing_amount_minor, stock, status, moderation_note, moderated_at, created_at, updated_at"
    )
    .eq("seller_id", sellerId)
    .order("created_at", { ascending: false });
}

/**
 * Creates a new product. The real insert policy (`products_seller_insert`)
 * REQUIRES status = 'draft' literally — a seller cannot insert any other
 * status, and the authenticated UPDATE grant does not include `status` at
 * all. That means there is currently no way, with the grants and
 * functions that exist in the frozen schema, for a seller to move a
 * product from draft to pending_review themselves, and no way for a
 * product_moderator to move it to approved/rejected either (the
 * moderator's only policy is `products_moderator_read` — read-only).
 *
 * This is a real, pre-existing gap in the frozen SQL, not something this
 * app invents a workaround for. See NOT_IMPLEMENTED_YET.md.
 */
export async function createDraftProduct(input: {
  seller_id: string;
  category_id: string;
  name: string;
  description: string;
  base_price_usdt: string;
}) {
  const supabase = getServerSupabase();
  return supabase
    .from("products")
    .insert({ ...input, status: "draft" as const })
    .select()
    .single();
}

/**
 * Calls the PROPOSED `submit_product_for_review(p_product_id)` RPC
 * designed in security/design/STEP8_SCHEMA_GAPS_DESIGN.md (Gap 1). This
 * function does NOT exist in the frozen SQL yet — no migration has been
 * created, modified or executed to add it. Until it is authorized and
 * actually implemented as real SQL, this call will fail with a
 * "function not found" style Postgrest error (see
 * lib/api/proposed-rpc.ts's isMissingSchemaError), which the UI is
 * expected to catch and show as MISSING_SCHEMA_MESSAGE rather than a raw
 * error. Kept out of lib/types/database.ts's Functions map deliberately
 * (see that file's header comment and lib/api/proposed-rpc.ts).
 */
export async function submitProductForReview(productId: string) {
  const supabase = getServerSupabase();
  return callProposedRpc(supabase, "submit_product_for_review", {
    p_product_id: productId,
  });
}
