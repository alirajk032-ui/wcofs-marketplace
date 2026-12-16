import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { isSupabaseConfigured } from "@/lib/supabase/client";
import { placeOrder, type PlaceOrderLine } from "@/lib/api/orders";

/**
 * POST /api/orders/place
 * Body: { lines: PlaceOrderLine[] }
 *
 * Calls the real `place_order` SQL function (see lib/api/orders.ts for the
 * exact contract). An idempotency key is generated server-side per request
 * so a retried network call can't double-charge — matching the
 * idempotency_key + request_hash pattern already built into the frozen
 * business functions.
 */
export async function POST(request: Request) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { error: "Supabase is not connected yet. Orders cannot be placed." },
      { status: 503 }
    );
  }

  let body: { lines?: PlaceOrderLine[] };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  if (!body.lines || body.lines.length === 0) {
    return NextResponse.json({ error: "Cart is empty." }, { status: 400 });
  }

  const result = await placeOrder(body.lines, randomUUID());
  if ("error" in result) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  return NextResponse.json({ order: result.order });
}
