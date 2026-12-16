import "server-only";

/**
 * Server-side Supabase client factories.
 *
 * PREPARED, NOT CONNECTED — see lib/supabase/client.ts for the same caveat.
 * Two factories are provided:
 *
 *  - getServerSupabase(): uses the request's cookies and the PUBLIC anon
 *    key, so it runs with the calling user's own RLS permissions. Use this
 *    for almost everything (reading products, placing an order as the
 *    signed-in buyer, etc).
 *
 *  - getServiceRoleSupabase(): uses SUPABASE_SERVICE_ROLE_KEY, which
 *    bypasses Row Level Security entirely. Per the F-02 design
 *    (security/design/STEP3_F02_SERVICE_ROLE_DESIGN_v2.md), this must be
 *    used as little as possible and never for seller-balance, product, or
 *    role writes — those go through the two-person-approval SQL functions
 *    instead, called via getServerSupabase() as the acting admin, not via
 *    service_role. This factory exists only for operations that
 *    genuinely cannot run under any user's RLS (e.g. a payment-provider
 *    webhook with no logged-in user), and every call site using it must
 *    say so in a comment, per that design doc.
 */

import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import type { Database } from "@/lib/types/database";
import { SupabaseNotConfiguredError, isSupabaseConfigured } from "@/lib/supabase/client";

export function getServerSupabase() {
  if (!isSupabaseConfigured()) {
    throw new SupabaseNotConfiguredError();
  }
  const cookieStore = cookies();
  return createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL as string,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY as string,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {
            // Called from a Server Component where cookies can't be
            // written; middleware.ts refreshes the session instead.
          }
        },
      },
    }
  );
}

export function isServiceRoleConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY
  );
}

export function getServiceRoleSupabase() {
  if (!isServiceRoleConfigured()) {
    throw new SupabaseNotConfiguredError();
  }
  return createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL as string,
    process.env.SUPABASE_SERVICE_ROLE_KEY as string,
    {
      cookies: { getAll: () => [], setAll: () => {} },
    }
  );
}
