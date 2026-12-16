import { isSupabaseConfigured } from "@/lib/supabase/client";
import SupabaseGate from "@/components/SupabaseGate";
import AdminGuard from "@/components/AdminGuard";
import { getServerSupabase } from "@/lib/supabase/server";
import SellerModerationRow from "@/components/SellerModerationRow";

export default async function AdminSellersPage() {
  if (!isSupabaseConfigured()) {
    return (
      <div className="container-page py-8">
        <SupabaseGate feature="Seller moderation">
          <div />
        </SupabaseGate>
      </div>
    );
  }
  return (
    <AdminGuard>
      <AdminSellersContent />
    </AdminGuard>
  );
}

async function AdminSellersContent() {
  const supabase = getServerSupabase();
  const { data: sellers } = await supabase
    .from("sellers")
    .select("*")
    .order("created_at", { ascending: false });

  return (
    <div className="container-page py-8">
      <h1 className="font-heading mb-6 text-2xl font-bold">Sellers</h1>
      <div className="space-y-2">
        {(sellers ?? []).map((seller) => (
          <SellerModerationRow key={seller.id} seller={seller} />
        ))}
        {(!sellers || sellers.length === 0) && (
          <p className="text-sm text-slate-500">No sellers yet.</p>
        )}
      </div>
    </div>
  );
}
