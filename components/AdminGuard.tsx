import type { ReactNode } from "react";
import { getCurrentProfile } from "@/lib/api/auth";

/**
 * Role check for admin pages. Middleware already redirects unauthenticated
 * visitors to /login; this additionally blocks a signed-in non-admin from
 * seeing admin content (middleware doesn't read `profiles.role`, so this
 * is the real enforcement point for the role, backed by RLS on the server
 * queries each page makes).
 */
export default async function AdminGuard({ children }: { children: ReactNode }) {
  const profile = await getCurrentProfile();
  if (!profile || profile.role !== "admin") {
    return (
      <div className="container-page py-16 text-center">
        <p className="text-sm text-slate-600">
          You need an admin account to view this page.
        </p>
      </div>
    );
  }
  return <>{children}</>;
}
