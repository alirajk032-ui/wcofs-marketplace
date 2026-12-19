/**
 * Browser-side Supabase client factory, plus two exports
 * (`isSupabaseConfigured`, `SupabaseNotConfiguredError`) that are pure and
 * environment-agnostic — safe to import from Server Components, Client
 * Components, and route handlers alike.
 *
 * Deliberately NOT marked "use client": this file is imported by many
 * Server Components (Header, every app/**\/page.tsx) purely for
 * `isSupabaseConfigured()`. A "use client" directive here previously made
 * Next.js treat every export — including that plain function — as a
 * client-reference needing a server-side proxy, which crashed with
 * `TypeError: (0, x.jv) is not a function` the moment a Server Component
 * tried to call it directly (confirmed by inspecting the built chunk: the
 * import resolved to `createProxy(...)`, a React Server Components
 * client-reference marker, not a callable function). Only
 * `getBrowserSupabase()` actually needs to run in the browser, and every
 * current call site of it already lives inside a file that has its own
 * "use client" directive (app/login, app/register,
 * components/NewProductForm, components/WithdrawalForm), which is what
 * actually establishes a client boundary in the Next.js App Router — a
 * directive on a leaf utility module like this one is neither necessary
 * nor correct.
 *
 * PREPARED, NOT CONNECTED: this reads NEXT_PUBLIC_SUPABASE_URL and
 * NEXT_PUBLIC_SUPABASE_ANON_KEY from the environment. Until the project
 * owner sets those (in a real .env.local, never committed) and explicitly
 * authorizes connecting to the live WCOFS Supabase project, both are
 * undefined and `getBrowserSupabase()` throws `SupabaseNotConfiguredError`
 * instead of silently creating a broken client. Every call site in this
 * app is expected to catch that and show "this feature needs Supabase to
 * be connected" rather than a generic crash — see components/SupabaseGate.tsx.
 */

import { createBrowserClient } from "@supabase/ssr";
import type { Database } from "@/lib/types/database";

export class SupabaseNotConfiguredError extends Error {
  constructor() {
    super(
      "Supabase is not connected yet. NEXT_PUBLIC_SUPABASE_URL / " +
        "NEXT_PUBLIC_SUPABASE_ANON_KEY are not set. This feature cannot " +
        "function until the project owner connects a real Supabase project."
    );
    this.name = "SupabaseNotConfiguredError";
  }
}

export function isSupabaseConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  );
}

export function getBrowserSupabase() {
  if (!isSupabaseConfigured()) {
    throw new SupabaseNotConfiguredError();
  }
  return createBrowserClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL as string,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY as string
  );
}
