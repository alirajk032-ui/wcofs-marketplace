import { NextResponse } from "next/server";
import { isSupabaseConfigured } from "@/lib/supabase/client";
import { submitProductForReview } from "@/lib/api/products";
import { isMissingSchemaError, MISSING_SCHEMA_MESSAGE } from "@/lib/api/proposed-rpc";

/**
 * POST /api/products/submit-for-review
 * Body: { productId }
 *
 * Calls the PROPOSED `submit_product_for_review` RPC (Gap 1 in
 * security/design/STEP8_SCHEMA_GAPS_DESIGN.md). This RPC does not exist
 * in the frozen SQL yet, so this route is expected to return 501 with
 * MISSING_SCHEMA_MESSAGE until that design is authorized and implemented
 * as real SQL — the interface is ready; the backing database change is
 * not. Route handler (not a direct client import) for the same
 * client/server import-boundary reason as /api/withdrawals/request.
 */
export async function POST(request: Request) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { error: "Supabase is not connected yet. Products cannot be submitted for review." },
      { status: 503 }
    );
  }

  let body: { productId?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  if (!body.productId) {
    return NextResponse.json({ error: "Missing required fields." }, { status: 400 });
  }

  const { error } = await submitProductForReview(body.productId);

  if (error) {
    if (isMissingSchemaError(error)) {
      return NextResponse.json({ error: MISSING_SCHEMA_MESSAGE }, { status: 501 });
    }
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  return NextResponse.json({ ok: true });
}
