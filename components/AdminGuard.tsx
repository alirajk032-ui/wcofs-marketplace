import type { ReactNode } from "react";
import { getCurrentProfile, getMyAdminRoles, hasRole } from "@/lib/api/auth";
import type { AdminRole } from "@/lib/types/database";

/**
 * Role check for staff pages. Roles live in admin_roles (see
 * lib/api/auth.ts), not on profiles — there is no single "admin" role in
 * the frozen schema. Pass the specific role each page actually needs
 * (matching the real RLS policy / function role check it relies on), so
 * the UI's gate matches the database's gate instead of just hiding a page
 * that would still 403 from Postgres.
 */
export default async function AdminGuard({
  children,
  require,
}: {
  children: ReactNode;
  require: AdminRole;
}) {
  const profile = await getCurrentProfile();
  if (!profile) {
    return (
      <div className="container-page py-16 text-center">
        <p className="text-sm text-slate-600">Sign in with a staff account to view this page.</p>
      </div>
    );
  }
  const roles = await getMyAdminRoles();
  if (!hasRole(roles, require)) {
    return (
      <div className="container-page py-16 text-center">
        <p className="text-sm text-slate-600">
          This page needs the <code>{require}</code> role (or{" "}
          <code>super_admin</code>), which your account doesn&apos;t currently
          have.
        </p>
      </div>
    );
  }
  return <>{children}</>;
}
