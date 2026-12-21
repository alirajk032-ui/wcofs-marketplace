import { NextResponse } from "next/server";
import { isSupabaseConfigured } from "@/lib/supabase/client";
import { requestRoleGrant } from "@/lib/api/admin";
import { isMissingSchemaError, MISSING_SCHEMA_MESSAGE } from "@/lib/api/proposed-rpc";

/**
 * POST /api/admin/roles/request
 * Body: { userId, role }
 *
 * Calls the PROPOSED `request_role_grant` RPC (D-5 in
 * security/design/STEP3_F02_SERVICE_ROLE_DESIGN_v2.md, Gap 3 in
 * STEP8_SCHEMA_GAPS_DESIGN.md) — the first step of the two-person role
 * grant flow. Does not exist in the frozen SQL yet, so this route is
 * expected to return 501 with MISSING_SCHEMA_MESSAGE until that design is
 * authorized and implemented as real SQL.
 */
export async function POST(request: Request) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { error: "Supabase is not connected yet. Role grants cannot be requested." },
      { status: 503 }
    );
  }

  let body: { userId?: string; role?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  if (!body.userId || !body.role) {
    return NextResponse.json({ error: "Missing required fields." }, { status: 400 });
  }

  const { error } = await requestRoleGrant(body.userId, body.role);

  if (error) {
    if (isMissingSchemaError(error)) {
      return NextResponse.json({ error: MISSING_SCHEMA_MESSAGE }, { status: 501 });
    }
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  return NextResponse.json({ ok: true });
}
