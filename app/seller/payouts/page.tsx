import { isSupabaseConfigured } from "@/lib/supabase/client";
import SupabaseGate from "@/components/SupabaseGate";
import { getCurrentProfile } from "@/lib/api/auth";
import { getServerSupabase } from "@/lib/supabase/server";
import { getSellerBalance, listLedgerEntries } from "@/lib/api/sellers";
import WithdrawalForm from "@/components/WithdrawalForm";

export default async function SellerPayoutsPage() {
  if (!isSupabaseConfigured()) {
    return (
      <div className="container-page py-8">
        <SupabaseGate feature="Payouts">
          <div />
        </SupabaseGate>
      </div>
    );
  }

  const profile = await getCurrentProfile();
  if (!profile) return <div className="container-page py-8">Not signed in.</div>;

  const supabase = getServerSupabase();
  const { data: seller } = await supabase
    .from("sellers")
    .select("*")
    .eq("profile_id", profile.id)
    .single();

  if (!seller) return <div className="container-page py-8">No seller account.</div>;

  const { data: balance } = await getSellerBalance(seller.id);
  const { data: ledger } = await listLedgerEntries(seller.id);

  const checksumBlocked = seller.address_checksum_status !== "verified";

  return (
    <div className="container-page py-8">
      <h1 className="font-heading mb-6 text-2xl font-bold">Payouts</h1>

      <div className="card mb-6 p-4">
        <p className="text-xs text-slate-500">Available balance</p>
        <p className="text-2xl font-semibold">{balance?.available_balance ?? "—"} USDT</p>
      </div>

      {checksumBlocked && (
        <div className="card mb-6 border-amber-300 bg-amber-50 p-4">
          <span className="badge-blocked">Withdrawals blocked</span>
          <p className="mt-2 text-sm text-amber-900">
            Per the EIP-55 address verification design
            (security/design/STEP5_F05_EIP55_DESIGN.md), ERC20/BEP20 payout
            addresses must pass a checksum check performed by a backend
            worker (Keccak-256 isn't available in Postgres) before a
            withdrawal can be approved. That worker is not built yet, so
            withdrawal requests are accepted but will not be approved for
            unverified addresses.
          </p>
        </div>
      )}

      <WithdrawalForm sellerId={seller.id} />

      <h2 className="font-heading mb-3 mt-8 text-lg font-bold">Ledger</h2>
      <div className="space-y-1">
        {(ledger ?? []).map((entry) => (
          <div key={entry.id} className="flex justify-between border-b border-slate-100 py-2 text-sm">
            <span>{entry.entry_type}</span>
            <span>{entry.amount}</span>
            <span className="text-slate-400">{new Date(entry.created_at).toLocaleDateString()}</span>
          </div>
        ))}
        {(!ledger || ledger.length === 0) && (
          <p className="text-sm text-slate-500">No ledger activity yet.</p>
        )}
      </div>
    </div>
  );
}
