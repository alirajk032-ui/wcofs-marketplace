import { isSupabaseConfigured } from "@/lib/supabase/client";
import SupabaseGate from "@/components/SupabaseGate";
import AdminGuard from "@/components/AdminGuard";
import { listAdminRoles } from "@/lib/api/admin";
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
    <AdminGuard require="super_admin">
      <AdminUsersContent />
    </AdminGuard>
  );
}

async function AdminUsersContent() {
  const { data: roles } = await listAdminRoles();

  return (
    <div className="container-page py-8">
      <h1 className="font-heading mb-2 text-2xl font-bold">Admin roles</h1>
      <p className="mb-6 max-w-xl text-sm text-slate-600">
        Read-only: <code>admin_roles</code> is service_role-only for writes,
        and no SQL has been written or executed to grant or revoke a role
        from the app. No migration exists for this yet, by instruction — see{" "}
        <code>NOT_IMPLEMENTED_YET.md</code>. A requester could never approve
        their own grant once a real grant/revoke function exists, since the
        table already requires a distinct <code>granted_by</code> actor.
      </p>
      <div className="space-y-2">
        {(roles ?? []).map((role, i) => (
          <RoleGrantRow key={`${role.user_id}-${role.role}-${i}`} role={role} />
        ))}
        {(!roles || roles.length === 0) && (
          <p className="text-sm text-slate-500">No admin roles granted yet.</p>
        )}
      </div>
    </div>
  );
}
