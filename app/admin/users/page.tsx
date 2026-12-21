import { isSupabaseConfigured } from "@/lib/supabase/client";
import SupabaseGate from "@/components/SupabaseGate";
import AdminGuard from "@/components/AdminGuard";
import { listAdminRoles, listRoleGrantRequests } from "@/lib/api/admin";
import RoleGrantRow from "@/components/RoleGrantRow";
import RoleGrantRequestPanel from "@/components/RoleGrantRequestPanel";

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
  // role_grant_requests is a PROPOSED table (D-5 /
  // STEP8_SCHEMA_GAPS_DESIGN.md Gap 3) that does not exist in the frozen
  // SQL yet, so this call is expected to error (undefined_table) until it
  // is authorized and created — treat any error as "no pending requests
  // to show" rather than breaking the page.
  const { data: pendingRequests } = await listRoleGrantRequests();

  return (
    <div className="container-page space-y-8 py-8">
      <div>
        <h1 className="font-heading mb-2 text-2xl font-bold">Admin roles</h1>
        <p className="mb-6 max-w-xl text-sm text-slate-600">
          Granting/revoking <code>admin_roles</code> rows is service_role-only
          at the database level. The request/approve flow below is a
          two-person design (see{" "}
          <code>security/design/STEP3_F02_SERVICE_ROLE_DESIGN_v2.md</code>)
          whose backing SQL has not been authorized or written yet — see{" "}
          <code>NOT_IMPLEMENTED_YET.md</code>. A requester could never
          approve their own grant once the real function exists, since the
          design requires a distinct approver.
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

      <RoleGrantRequestPanel pendingRequests={pendingRequests ?? []} />
    </div>
  );
}
