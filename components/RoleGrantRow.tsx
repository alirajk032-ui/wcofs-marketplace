import type { AdminRoleRow } from "@/lib/types/database";

/**
 * Read-only by the database's own design: `admin_roles` is service_role
 * only for writes, and there is no RPC anywhere in the frozen schema to
 * grant or revoke a role. A super_admin can see every row here (the RLS
 * read policy is `user_id = auth.uid() OR has_role('super_admin')`), but
 * nothing in this codebase — or in the current database grants — can
 * change one. See NOT_IMPLEMENTED_YET.md.
 */
export default function RoleGrantRow({ role }: { role: AdminRoleRow }) {
  return (
    <div className="card flex items-center justify-between p-4">
      <div>
        <p className="font-medium">{role.user_id}</p>
        <p className="text-xs text-slate-500">
          Granted {new Date(role.granted_at).toLocaleString()}
          {role.granted_by ? ` by ${role.granted_by}` : ""}
        </p>
      </div>
      <span className="rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-medium text-brand-700">
        {role.role}
      </span>
    </div>
  );
}
