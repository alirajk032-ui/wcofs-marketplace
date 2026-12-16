import { isSupabaseConfigured } from "@/lib/supabase/client";
import SupabaseGate from "@/components/SupabaseGate";
import AdminGuard from "@/components/AdminGuard";
import { getServerSupabase } from "@/lib/supabase/server";
import RoleGrantRow from "@/components/RoleGrantRow";

export default async function AdminUsersPage() {
  if (!isSupabaseConfigured()) {
    return (
      <div className="container-page py-8">
        <SupabaseGate feature="User and role management">
          <div />
        </SupabaseGate>
      </div>
    );
  }
  return (
    <AdminGuard>
      <AdminUsersContent />
    </AdminGuard>
  );
}

async function AdminUsersContent() {
  const supabase = getServerSupabase();
  const { data: profiles } = await supabase
    .from("profiles")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(100);

  return (
    <div className="container-page py-8">
      <h1 className="font-heading mb-2 text-2xl font-bold">Users</h1>
      <p className="mb-6 max-w-xl text-sm text-slate-600">
        Role changes go through the F-02-designed two-person approval
        (request_role_grant / approve_role_grant — database/migrations/012,
        not yet executed). A requester can never approve their own request,
        and no one can grant themselves a role.
      </p>
      <div className="space-y-2">
        {(profiles ?? []).map((p) => (
          <RoleGrantRow key={p.id} profile={p} />
        ))}
        {(!profiles || profiles.length === 0) && (
          <p className="text-sm text-slate-500">No users yet.</p>
        )}
      </div>
    </div>
  );
}
