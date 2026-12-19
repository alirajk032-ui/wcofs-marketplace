import { getServerSupabase } from "@/lib/supabase/server";
import type { OrderSummary } from "@/lib/types/database";

export interface PlaceOrderLine {
  product_id: string;
  quantity: number;
}

/**
 * Calls the real `place_order(p_items jsonb, p_display_currency text,
 * p_idempotency_key text)` function from
 * database/original/011_business_functions.sql (frozen v2). p_items is a
 * JSON array of {product_id, quantity} objects — the function derives
 * price, seller, and stock from the products table itself and computes
 * the FX conversion internally, so no price or currency total is ever
 * sent from the client. Returns the jsonb shape of private.order_summary().
 */
export async function placeOrder(
  lines: PlaceOrderLine[],
  displayCurrency: string,
  idempotencyKey: string
): Promise<{ order: OrderSummary } | { error: string }> {
  const supabase = getServerSupabase();
  const { data, error } = await supabase.rpc("place_order", {
    p_items: lines,
    p_display_currency: displayCurrency,
    p_idempotency_key: idempotencyKey,
  });

  if (error) {
    return { error: error.message };
  }
  return { order: data as unknown as OrderSummary };
}

export async function getBuyerOrders(buyerId: string) {
  const supabase = getServerSupabase();
  return supabase
    .from("orders")
    .select("*, order_items(*)")
    .eq("buyer_id", buyerId)
    .order("created_at", { ascending: false });
}

export async function cancelOrder(orderId: string) {
  const supabase = getServerSupabase();
  return supabase.rpc("cancel_order", { p_order_id: orderId });
}
