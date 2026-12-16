"use client";

/**
 * Browser-side Supabase client factory.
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
