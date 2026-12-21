import { isSupabaseConfigured } from "@/lib/supabase/client";

export const metadata = { title: "Build status" };

const blockers = [
  {
    title: "Supabase is not connected",
    detail:
      "NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY / " +
      "SUPABASE_SERVICE_ROLE_KEY are not set. Every feature that reads or " +
      "writes real data — accounts, products, cart checkout, dashboards — " +
      "is wired to real code but has nothing to talk to until the project " +
      "owner explicitly connects the real Supabase project and sets these " +
      "as real environment variables. The project's reference and URL are " +
      "recorded in database/SUPABASE_PROJECT.md for when that happens.",
  },
  {
    title: "No payment provider is connected",
    detail:
      "Checkout creates a real pending_payment order via place_order(), " +
      "but nothing marks it paid — apply_payment()/apply_refund() are " +
      "service_role-only and meant to be called by a payment webhook, " +
      "which requires choosing and integrating a real payment/crypto " +
      "provider. Not decided yet.",
  },
  {
    title: "Three real gaps in the frozen SQL have no write path yet",
    detail:
      "Confirmed by reading the frozen schema directly, not assumed: (1) " +
      "a seller can insert a product only as status='draft' and there is " +
      "no RPC to move it to pending_review; (2) " +
      "reviewer_list_seller_applications() can read seller applications " +
      "but there is no RPC to approve/reject one; (3) admin_roles is " +
      "service_role-only with no RPC to grant or revoke a role. All three " +
      "now have a reviewed design (security/design/STEP8_SCHEMA_GAPS_DESIGN.md " +
      "and STEP3_F02_SERVICE_ROLE_DESIGN_v2.md) and a built UI that calls " +
      "the proposed functions by name (submit for review, approve/reject, " +
      "role-grant request/approve) — every one of those calls is expected " +
      "to fail cleanly with a 'not authorized yet' message, since no SQL " +
      "has been written or executed to close any of these, by explicit " +
      "instruction. See NOT_IMPLEMENTED_YET.md for the full detail.",
  },
  {
    title: "PATCH_F01 is still unmerged",
    detail:
      "The reviewed and tested fix for the available-balance double-spend " +
      "race (database/patches/PATCH_F01_available_balance_holds_UNMERGED.sql) " +
      "has not been merged into the original SQL files, per explicit " +
      "instruction. Seller balances read from the seller_balances view can " +
      "still be wrong in that specific concurrent-withdrawal race until it is.",
  },
  {
    title: "EIP-55 checksum worker is built; the database still doesn't check it",
    detail:
      "Postgres has no Keccak-256, so request_withdrawal()'s own comment " +
      "says the server-side caller must verify EIP-55 before calling it. " +
      "lib/eip55.ts is a from-scratch, dependency-free Keccak-256 + EIP-55 " +
      "implementation, verified against the official EIP-55 test vectors " +
      "and known keccak256 test vectors before being wired in. " +
      "requestWithdrawal() (lib/api/sellers.ts) runs it for BEP20/ERC20 " +
      "addresses before ever calling the database, and blocks on a failed " +
      "checksum — but this is an application-layer check only; the " +
      "database itself still only validates 0x+40-hex format, not the " +
      "checksum, exactly as its own comment says.",
  },
  {
    title: "npm install / npm run build",
    detail:
      "See the latest build report for the current result in this " +
      "environment.",
  },
];

export default function StatusPage() {
  return (
    <div className="container-page max-w-2xl py-12">
      <h1 className="font-heading mb-2 text-2xl font-bold">Build status</h1>
      <p className="mb-6 text-sm text-slate-600">
        Supabase connected in this deployment: <strong>{isSupabaseConfigured() ? "yes" : "no"}</strong>
      </p>
      <div className="space-y-4">
        {blockers.map((b) => (
          <div key={b.title} className="card p-4">
            <p className="font-semibold text-slate-900">{b.title}</p>
            <p className="mt-1 text-sm text-slate-600">{b.detail}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
