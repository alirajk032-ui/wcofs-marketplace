import "server-only";
import { getServerSupabase } from "@/lib/supabase/server";
import type { Order } from "@/lib/types/database";

/**
 * Wraps the real `place_order` SQL function defined in
 * database/original/011_business_functions.sql (frozen v2). That function:
 *  - takes the buyer, a list of (product_id, quantity) lines, and an
 *    idempotency key,
 *  - locks the referenced products by id (in id order, to avoid deadlocks),
 *  - validates stock/price, creates the order + order_items rows,
 *  - does NOT write to ledger_entries (confirmed by reading the function
 *    body — see STEP2_F04_LEDGER_AUDIT_TEST_SPEC_v2_ADDENDUM.md).
 *
 * This wrapper does not invent a different contract; it calls the RPC with
 * the same argument names the SQL function declares. It cannot be tested
 * end-to-end until Supabase is connected (see README_APP.md).
 */
export interface PlaceOrderLine {
  product_id: string;
  quantity: number;
}

export async function placeOrder(
  lines: PlaceOrderLine[],
  idempotencyKey: string
): Promise<{ order: Order } | { error: string }> {
  const supabase = getServerSupabase();
  const { data, error } = await supabase.rpc("place_order", {
    p_lines: lines,
    p_idempotency_key: idempotencyKey,
  } as never);

  if (error) {
    return { error: error.message };
  }
  return { order: data as unknown as Order };
}

export async function getBuyerOrders(buyerId: string) {
  const supabase = getServerSupabase();
  return supabase
    .from("orders")
    .select("*, order_items(*)")
    .eq("buyer_id", buyerId)
    .order("created_at", { ascending: false });
}
