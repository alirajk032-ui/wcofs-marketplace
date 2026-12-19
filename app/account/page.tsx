import Link from "next/link";
import { isSupabaseConfigured } from "@/lib/supabase/client";
import SupabaseGate from "@/components/SupabaseGate";
import { getCurrentProfile } from "@/lib/api/auth";
import { getServerSupabase } from "@/lib/supabase/server";

export default async function AccountPage() {
  if (!isSupabaseConfigured()) {
    return (
      <div className="container-page py-8">
        <SupabaseGate feature="Your account">
          <div />
        </SupabaseGate>
      </div>
    );
  }

  const profile = await getCurrentProfile();

  if (!profile) {
    return (
      <div className="container-page py-8">
        <p className="text-sm text-slate-600">Not signed in.</p>
      </div>
    );
  }

  // Being a seller means having a row in `sellers`, keyed by user_id —
  // there is no "role" column on profiles. See lib/api/sellers.ts.
  const supabase = getServerSupabase();
  const { data: seller } = await supabase
    .from("sellers")
    .select("id")
    .eq("user_id", profile.id)
    .maybeSingle();

  return (
    <div className="container-page py-8">
      <h1 className="font-heading mb-6 text-2xl font-bold">My account</h1>
      <div className="card max-w-md p-4">
        <p className="text-sm text-slate-600">Signed in as</p>
        <p className="font-medium">{profile.display_name ?? "—"}</p>
        <p className="text-sm text-slate-500">Account status: {profile.account_status}</p>
        <div className="mt-4 flex flex-col gap-2">
          <Link href="/account/orders" className="btn-secondary">My orders</Link>
          {seller ? (
            <Link href="/seller/dashboard" className="btn-secondary">Seller dashboard</Link>
          ) : (
            <Link href="/seller/apply" className="btn-secondary">Become a seller</Link>
          )}
        </div>
      </div>
    </div>
  );
}
