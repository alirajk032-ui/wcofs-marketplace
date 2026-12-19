import Link from "next/link";
import { getCurrentProfile, getMyAdminRoles } from "@/lib/api/auth";
import { isSupabaseConfigured } from "@/lib/supabase/client";
import CartBadge from "@/components/CartBadge";

export default async function Header() {
  const connected = isSupabaseConfigured();
  const { profile, roles } = connected ? await safeIdentity() : { profile: null, roles: [] };

  return (
    <header className="border-b border-slate-200 bg-white">
      {!connected && (
        <div className="bg-amber-50 py-1 text-center text-xs font-medium text-amber-800">
          Supabase is not connected — accounts, orders and dashboards are disabled.{" "}
          <Link href="/status" className="underline">
            Details
          </Link>
        </div>
      )}
      <div className="container-page flex h-16 items-center justify-between">
        <Link href="/" className="font-heading text-xl font-bold text-brand-500">
          WCOFS
        </Link>
        <nav className="hidden items-center gap-6 text-sm font-medium text-slate-700 sm:flex">
          <Link href="/shop" className="hover:text-brand-500">
            Shop
          </Link>
          <Link href="/seller/apply" className="hover:text-brand-500">
            Sell on WCOFS
          </Link>
          {/* Roles live in admin_roles, not on profiles — see lib/api/auth.ts. */}
          {roles.length > 0 && (
            <Link href="/admin/dashboard" className="hover:text-brand-500">
              Staff
            </Link>
          )}
        </nav>
        <div className="flex items-center gap-3">
          <Link href="/cart" className="relative text-sm font-medium text-slate-700 hover:text-brand-500">
            Cart
            <CartBadge />
          </Link>
          {profile ? (
            <Link href="/account" className="btn-secondary !py-1.5 !text-xs">
              My account
            </Link>
          ) : (
            <Link href="/login" className="btn-primary !py-1.5 !text-xs">
              Sign in
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}

async function safeIdentity() {
  try {
    const profile = await getCurrentProfile();
    const roles = profile ? await getMyAdminRoles() : [];
    return { profile, roles };
  } catch {
    return { profile: null, roles: [] };
  }
}
