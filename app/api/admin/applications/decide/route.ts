import { NextResponse } from "next/server";
import { isSupabaseConfigured } from "@/lib/supabase/client";
import { decideSellerApplication } from "@/lib/api/admin";
import { isMissingSchemaError, MISSING_SCHEMA_MESSAGE } from "@/lib/api/proposed-rpc";

/**
 * POST /api/admin/applications/decide
 * Body: { applicationId, decision: "approve" | "reject", reason? }
 *
 * Calls the PROPOSED `decide_seller_application` RPC (Gap 2 in
 * security/design/STEP8_SCHEMA_GAPS_DESIGN.md). Does not exist in the
 * frozen SQL yet, so this route is expected to return 501 with
 * MISSING_SCHEMA_MESSAGE until that design is authorized and implemented
 * as real SQL. See the design doc's open question on whether this
 * decision should require two-person approval — not resolved here.
 */
export async function POST(request: Request) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { error: "Supabase is not connected yet. Applications cannot be decided." },
      { status: 503 }
    );
  }

  let body: { applicationId?: string; decision?: "approve" | "reject"; reason?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  if (
    !body.applicationId ||
    !body.decision ||
    (body.decision !== "approve" && body.decision !== "reject")
  ) {
    return NextResponse.json({ error: "Missing or invalid required fields." }, { status: 400 });
  }
  if (body.decision === "reject" && !body.reason) {
    return NextResponse.json(
      { error: "A reason is required to reject an application." },
      { status: 400 }
    );
  }

  const { error } = await decideSellerApplication(body.applicationId, body.decision, body.reason);

  if (error) {
    if (isMissingSchemaError(error)) {
      return NextResponse.json({ error: MISSING_SCHEMA_MESSAGE }, { status: 501 });
    }
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  return NextResponse.json({ ok: true });
}
