import { isSupabaseConfigured } from "@/lib/supabase/client";

export const metadata = { title: "Build status" };

const blockers = [
  {
    title: "Supabase is not connected",
    detail:
      "NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY are not set. " +
      "Every feature that reads or writes real data — accounts, products, " +
      "cart checkout, dashboards — is wired to real code but has nothing to " +
      "talk to until the project owner explicitly connects the real " +
      "Supabase project and sets these as real environment variables.",
  },
  {
    title: "No payment provider is connected",
    detail:
      "Checkout creates a real pending_payment order via place_order(), " +
      "but nothing marks it paid — that requires choosing and integrating " +
      "a real payment/crypto provider, which has not been decided yet.",
  },
  {
    title: "F-02 / F-04 migrations are drafted but not executed",
    detail:
      "database/migrations/012_f02_service_role_hardening.sql and " +
      "013_f04_audit_hardening.sql implement the already-approved security " +
      "designs (two-person ledger adjustment, seller suspend/reinstate, " +
      "product moderation, role grants, audit triggers). They have not " +
      "been run against any database, including the disposable local " +
      "scratch cluster used earlier in this project, because the owner's " +
      "latest instructions include \"No SQL execution\" without further " +
      "qualification. Until they are reviewed, approved for execution, and " +
      "actually run, the functions they define (suspend_seller, " +
      "approve_product, reject_product, request_role_grant, etc.) do not " +
      "exist in any database, and the UI buttons that call them will fail " +
      "with a clear 'function does not exist' error rather than silently " +
      "doing nothing.",
  },
  {
    title: "PATCH_F01 is still unmerged",
    detail:
      "The reviewed and tested fix for the available-balance double-spend " +
      "race (database/patches/PATCH_F01_available_balance_holds_UNMERGED.sql) " +
      "has not been merged into the original SQL files, per explicit " +
      "instruction. Seller balances read from seller_balances can still be " +
      "wrong in that specific concurrent-withdrawal race until it is.",
  },
  {
    title: "EIP-55 checksum verification needs a backend worker",
    detail:
      "Keccak-256 (needed for ERC20/BEP20 address checksums) can't run in " +
      "Postgres. The withdrawal flow is built to block on " +
      "address_checksum_status, but nothing currently sets it to " +
      "'verified' — that needs a small backend worker using a maintained " +
      "Keccak library, not yet built.",
  },
  {
    title: "npm install has not been run / verified",
    detail:
      "This environment's package-manager network access is restricted, " +
      "so package.json and all source files were hand-written without " +
      "being able to run `npm install` or `npm run build` to confirm they " +
      "install and compile cleanly. Treat this as unverified until someone " +
      "runs those commands in an environment with registry access.",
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
