import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { isSupabaseConfigured } from "@/lib/supabase/client";

/**
 * Route protection for buyer/seller/admin areas.
 *
 * If Supabase isn't configured yet (no env vars set), this middleware does
 * NOT pretend everyone is logged out silently — it lets requests through
 * but the pages themselves (via getCurrentProfile()) show a clear
 * "Supabase not connected" state rather than a fake dashboard. Once
 * Supabase is connected, this middleware only checks that a session
 * exists (redirecting signed-out visitors to /login). There is no "role"
 * column on profiles in the frozen schema to check here — the specific
 * admin_roles role each staff page needs is checked by AdminGuard, inside
 * the page itself (lib/api/auth.ts:getMyAdminRoles/hasRole), since that
 * check needs a per-page required role, not a single admin/not-admin
 * split.
 */
export async function middleware(request: NextRequest) {
  const response = NextResponse.next({ request });

  if (!isSupabaseConfigured()) {
    return response;
  }

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL as string,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY as string,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (cookiesToSet) => {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const path = request.nextUrl.pathname;
  const protectedPrefixes = ["/account", "/seller/dashboard", "/admin"];
  const needsAuth = protectedPrefixes.some((p) => path.startsWith(p));

  if (needsAuth && !user) {
    const redirectUrl = new URL("/login", request.url);
    redirectUrl.searchParams.set("redirectTo", path);
    return NextResponse.redirect(redirectUrl);
  }

  return response;
}

export const config = {
  matcher: ["/account/:path*", "/seller/dashboard/:path*", "/admin/:path*"],
};
