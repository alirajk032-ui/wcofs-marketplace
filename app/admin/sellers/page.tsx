import { isSupabaseConfigured } from "@/lib/supabase/client";
import SupabaseGate from "@/components/SupabaseGate";
import AdminGuard from "@/components/AdminGuard";
import { listOpenSellerApplications } from "@/lib/api/admin";
import SellerModerationRow from "@/components/SellerModerationRow";

export default async function AdminSellersPage() {
  if (!isSupabaseConfigured()) {
    return (
      <div className="container-page py-8">
        <SupabaseGate feature="Seller application review">
          <div />
        </SupabaseGate>
      </div>
    );
  }
  return (
    <AdminGuard require="seller_reviewer">
      <AdminSellersContent />
    </AdminGuard>
  );
}

async function AdminSellersContent() {
  const { data: applications } = await listOpenSellerApplications();

  return (
    <div className="container-page py-8">
      <h1 className="font-heading mb-2 text-2xl font-bold">Seller applications</h1>
      <p className="mb-6 max-w-xl text-sm text-slate-600">
        Read-only: <code>reviewer_list_seller_applications</code> is the only
        way to read these, and there is no decision RPC yet to approve or
        reject one. See <code>NOT_IMPLEMENTED_YET.md</code>.
      </p>
      <div className="space-y-2">
        {(applications ?? []).map((application) => (
          <SellerModerationRow key={application.id} application={application} />
        ))}
        {(!applications || applications.length === 0) && (
          <p className="text-sm text-slate-500">No open applications right now.</p>
        )}
      </div>
    </div>
  );
}
