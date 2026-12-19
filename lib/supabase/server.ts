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
 *    bypasses Row Level Security entirely. In the frozen schema, the only
 *    functions that require service_role are apply_payment(),
 *    apply_refund(), and expire_unpaid_orders() — all meant to be called
 *    by a payment-provider webhook or a scheduled job, never by a
 *    logged-in user's own request. This codebase does not call any of
 *    them yet (no payment provider is integrated — see app/status), so
 *    this factory currently has no call sites; it exists ready for the
 *    webhook handler that integrating a payment provider will need. It
 *    must never be used for anything an authenticated user's own RLS
 *    already covers (reading products, placing orders, requesting a
 *    withdrawal, reviewing one as finance_reviewer, etc.) — those all go
 *    through getServerSupabase() so the database's own RLS and role
 *    checks keep applying.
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
