import { NextResponse } from "next/server";
import { isSupabaseConfigured } from "@/lib/supabase/client";
import { approveRoleGrant } from "@/lib/api/admin";
import { isMissingSchemaError, MISSING_SCHEMA_MESSAGE } from "@/lib/api/proposed-rpc";

/**
 * POST /api/admin/roles/approve
 * Body: { requestId, decision: "approve" | "reject", note? }
 *
 * Calls the PROPOSED `approve_role_grant` RPC (D-5 in
 * security/design/STEP3_F02_SERVICE_ROLE_DESIGN_v2.md) — the second
 * ("different approver") step of the two-person role grant flow. Does
 * not exist in the frozen SQL yet, so this route is expected to return
 * 501 with MISSING_SCHEMA_MESSAGE until that design is authorized and
 * implemented as real SQL (including its approver != requester check,
 * which this route does not and cannot enforce client-side).
 */
export async function POST(request: Request) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { error: "Supabase is not connected yet. Role grants cannot be approved." },
      { status: 503 }
    );
  }

  let body: { requestId?: string; decision?: "approve" | "reject"; note?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  if (
    !body.requestId ||
    !body.decision ||
    (body.decision !== "approve" && body.decision !== "reject")
  ) {
    return NextResponse.json({ error: "Missing or invalid required fields." }, { status: 400 });
  }

  const { error } = await approveRoleGrant(body.requestId, body.decision, body.note);

  if (error) {
    if (isMissingSchemaError(error)) {
      return NextResponse.json({ error: MISSING_SCHEMA_MESSAGE }, { status: 501 });
    }
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  return NextResponse.json({ ok: true });
}
