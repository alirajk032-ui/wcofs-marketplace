import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { isSupabaseConfigured } from "@/lib/supabase/client";
import { requestWithdrawal } from "@/lib/api/sellers";

/**
 * POST /api/withdrawals/request
 * Body: { sellerId, amount_usdt, network, destination_address }
 *
 * USDT-network withdrawals only (method: 'usdt') in this stage — 'local'
 * withdrawals additionally need a verified seller_payout_accounts row and
 * an fx_quotes row, which have no app-facing creation flow built yet.
 * Runs the EIP-55 worker (lib/eip55.ts, via lib/api/sellers.ts) for
 * BEP20/ERC20 before ever calling the database, per the frozen SQL's own
 * comment that the server-side caller must do this.
 */
export async function POST(request: Request) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { error: "Supabase is not connected yet. Withdrawals cannot be requested." },
      { status: 503 }
    );
  }

  let body: {
    sellerId?: string;
    amount_usdt?: string;
    network?: "TRC20" | "BEP20" | "ERC20";
    destination_address?: string;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  if (!body.sellerId || !body.amount_usdt || !body.network || !body.destination_address) {
    return NextResponse.json({ error: "Missing required fields." }, { status: 400 });
  }

  const { data, error } = await requestWithdrawal(body.sellerId, {
    method: "usdt",
    amount_usdt: body.amount_usdt,
    network: body.network,
    destination_address: body.destination_address,
    idempotency_key: randomUUID(),
  });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  return NextResponse.json({ withdrawalId: data });
}
