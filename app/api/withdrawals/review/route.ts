import { NextResponse } from "next/server";
import { isSupabaseConfigured } from "@/lib/supabase/client";
import { reviewWithdrawal } from "@/lib/api/sellers";

/**
 * POST /api/withdrawals/review
 * Body: { withdrawalId, decision, note?, completionReference? }
 *
 * Calls the real `review_withdrawal` RPC (lib/api/sellers.ts). This exists
 * as a route handler — not a direct client import of lib/api/sellers.ts —
 * because that module pulls in lib/supabase/server.ts, which imports
 * "server-only" and next/headers; a "use client" component (like
 * components/WithdrawalReviewRow.tsx) cannot import that chain directly,
 * or the build fails. Same pattern as /api/withdrawals/request.
 */
export async function POST(request: Request) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { error: "Supabase is not connected yet. Withdrawals cannot be reviewed." },
      { status: 503 }
    );
  }

  let body: {
    withdrawalId?: string;
    decision?: "approve" | "reject" | "complete";
    note?: string;
    completionReference?: string;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  if (!body.withdrawalId || !body.decision) {
    return NextResponse.json({ error: "Missing required fields." }, { status: 400 });
  }

  const { error } = await reviewWithdrawal(
    body.withdrawalId,
    body.decision,
    body.note,
    body.completionReference
  );

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  return NextResponse.json({ ok: true });
}
