import { NextResponse } from "next/server";
import { isSupabaseConfigured } from "@/lib/supabase/client";
import { decideProduct } from "@/lib/api/admin";
import { isMissingSchemaError, MISSING_SCHEMA_MESSAGE } from "@/lib/api/proposed-rpc";

/**
 * POST /api/admin/products/decide
 * Body: { productId, decision: "approve" | "reject", reason? }
 *
 * Calls the PROPOSED `approve_product` / `reject_product` RPCs (D-4 in
 * security/design/STEP3_F02_SERVICE_ROLE_DESIGN_v2.md). Neither exists in
 * the frozen SQL yet, so this route is expected to return 501 with
 * MISSING_SCHEMA_MESSAGE until that design is authorized and implemented
 * as real SQL.
 */
export async function POST(request: Request) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { error: "Supabase is not connected yet. Products cannot be moderated." },
      { status: 503 }
    );
  }

  let body: { productId?: string; decision?: "approve" | "reject"; reason?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  if (!body.productId || !body.decision || (body.decision !== "approve" && body.decision !== "reject")) {
    return NextResponse.json({ error: "Missing or invalid required fields." }, { status: 400 });
  }
  if (body.decision === "reject" && !body.reason) {
    return NextResponse.json(
      { error: "A reason is required to reject a product." },
      { status: 400 }
    );
  }

  const { error } = await decideProduct(body.productId, body.decision, body.reason);

  if (error) {
    if (isMissingSchemaError(error)) {
      return NextResponse.json({ error: MISSING_SCHEMA_MESSAGE }, { status: 501 });
    }
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  return NextResponse.json({ ok: true });
}
