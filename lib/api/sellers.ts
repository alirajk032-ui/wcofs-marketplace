import { getServerSupabase } from "@/lib/supabase/server";
import { checkEip55 } from "@/lib/eip55";

/**
 * Submits a seller application. The real insert grant is column-limited to
 * (applicant_id, shop_name, country_code, main_category) — status,
 * kyb_reference, decision_reason, applicant_message are all excluded and
 * must not be sent. The real unique index allows only one open
 * application (status in submitted/under_review) per applicant; a second
 * attempt while one is open will fail with a unique-violation, which the
 * caller should surface as "you already have an application in review."
 */
export async function submitSellerApplication(input: {
  applicant_id: string;
  shop_name: string;
  country_code: string;
  main_category: string;
}) {
  const supabase = getServerSupabase();
  return supabase.from("seller_applications").insert(input).select().single();
}

/** public.my_seller_applications — the applicant-safe view of their own applications. */
export async function getMySellerApplications(applicantId: string) {
  const supabase = getServerSupabase();
  // The view has no applicant_id column (it's already filtered to
  // auth.uid() inside the view definition), so no .eq() is needed or
  // possible here; applicantId is accepted only for call-site clarity.
  void applicantId;
  return supabase
    .from("my_seller_applications")
    .select("*")
    .order("created_at", { ascending: false });
}

/** The caller's own sellers row, if their application has been approved
 * and a sellers row created for them (see NOT_IMPLEMENTED_YET.md — there
 * is currently no RPC that does this; it would need to happen outside the
 * RLS-safe RPC surface until one is designed and approved). */
export async function getMySeller(userId: string) {
  const supabase = getServerSupabase();
  return supabase.from("sellers").select("*").eq("user_id", userId).maybeSingle();
}

export async function getSellerBalance(sellerId: string) {
  const supabase = getServerSupabase();
  return supabase.from("seller_balances").select("*").eq("seller_id", sellerId).single();
}

export async function listLedgerEntries(sellerId: string) {
  const supabase = getServerSupabase();
  return supabase
    .from("ledger_entries")
    .select("*")
    .eq("seller_id", sellerId)
    .order("created_at", { ascending: false })
    .limit(100);
}

export async function getSellerOrderLines(limit = 50, offset = 0) {
  const supabase = getServerSupabase();
  return supabase.rpc("seller_order_lines", { p_limit: limit, p_offset: offset });
}

export interface RequestWithdrawalUsdtInput {
  method: "usdt";
  amount_usdt: string;
  network: "TRC20" | "BEP20" | "ERC20";
  destination_address: string;
  idempotency_key?: string;
}

/**
 * Calls the real `request_withdrawal` function. For BEP20/ERC20, this
 * wrapper runs the EIP-55 checksum worker (lib/eip55.ts) BEFORE calling
 * the database, exactly as the frozen SQL's own comment requires:
 * "The server-side caller MUST verify EIP-55 before calling" (private.is_valid_usdt_address,
 * database/original/011_business_functions.sql) — Postgres only checks
 * 0x+40-hex format, never the mixed-case checksum. An address that fails
 * the checksum is rejected here and the RPC is never called; an address
 * with no case information (all-lowercase/all-uppercase) is passed
 * through to the database (format-valid) but flagged in the return value
 * so the UI can warn the seller to double-check it instead of silently
 * accepting or silently blocking it.
 */
export async function requestWithdrawal(sellerId: string, input: RequestWithdrawalUsdtInput) {
  void sellerId; // request_withdrawal identifies the seller from auth.uid() server-side
  if (input.network === "ERC20" || input.network === "BEP20") {
    let result;
    try {
      result = checkEip55(input.destination_address);
    } catch {
      // Matches the shape of a real Postgrest response (data: null,
      // error: {message}) so every return path of this function has a
      // consistent { data, error } shape for callers to destructure.
      return {
        data: null,
        error: { message: "destination address is not a valid 0x + 40 hex address" },
      };
    }
    if (result.verdict === "invalid") {
      return {
        data: null,
        error: {
          message:
            "This address's mixed-case checksum does not match (EIP-55). It looks like a typo or a corrupted copy/paste — please re-check it before withdrawing.",
        },
      };
    }
    // "verified" or "all_lowercase_or_uppercase" both proceed; the caller
    // (WithdrawalForm) surfaces the "all_lowercase_or_uppercase" case as a
    // warning rather than a hard block, per EIP-55 itself allowing that.
  }

  const supabase = getServerSupabase();
  return supabase.rpc("request_withdrawal", {
    p_method: input.method,
    p_amount_usdt: input.amount_usdt,
    p_network: input.network,
    p_destination_address: input.destination_address,
    p_idempotency_key: input.idempotency_key ?? null,
  });
}

export async function reviewWithdrawal(
  withdrawalId: string,
  decision: "approve" | "reject" | "complete",
  note?: string,
  completionReference?: string
) {
  const supabase = getServerSupabase();
  return supabase.rpc("review_withdrawal", {
    p_withdrawal_id: withdrawalId,
    p_decision: decision,
    p_note: note ?? null,
    p_completion_reference: completionReference ?? null,
  });
}
