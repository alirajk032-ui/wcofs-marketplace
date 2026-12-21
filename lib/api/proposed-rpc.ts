import type { PostgrestError } from "@supabase/supabase-js";

/**
 * Calls an RPC that is only a PROPOSED design
 * (security/design/STEP8_SCHEMA_GAPS_DESIGN.md,
 * STEP3_F02_SERVICE_ROLE_DESIGN_v2.md) — not yet implemented in the frozen
 * SQL. These are deliberately NOT added to lib/types/database.ts's
 * Functions map, which mirrors the real frozen schema exactly; adding a
 * speculative RPC name there would misrepresent that file's one job
 * (exactly the mistake this project already corrected once — see
 * README_APP.md's "Schema-correctness correction"). This is the one place
 * in the codebase where an untyped `.rpc()` call is intentional, and it
 * exists only so the app layer (forms, buttons, approval queues) can be
 * built and reviewed now, while the actual call will fail — clearly and
 * safely — until the design above is authorized and implemented as real,
 * executed SQL.
 */
export async function callProposedRpc<T = unknown>(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  fn: string,
  args: Record<string, unknown>
): Promise<{ data: T | null; error: PostgrestError | null }> {
  return supabase.rpc(fn, args);
}

/**
 * Selects from a table that is only a PROPOSED design (e.g.
 * `role_grant_requests` in STEP3_F02_SERVICE_ROLE_DESIGN_v2.md's D-5) and
 * so does not exist in lib/types/database.ts's Database type — a typed
 * `.from(...)` call on it would fail `tsc`. Deliberately untyped for the
 * same reason as callProposedRpc above: the query will fail — clearly and
 * safely, as 42P01/undefined_table — until the table is authorized and
 * actually created.
 */
export async function selectFromProposedTable<T = unknown>(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  table: string,
  select: string,
  modify?: (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    query: any
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ) => any
): Promise<{ data: T | null; error: PostgrestError | null }> {
  let query = supabase.from(table).select(select);
  if (modify) query = modify(query);
  return query;
}

/**
 * True when a Postgrest error looks like "the function/table this RPC or
 * query needs doesn't exist in the database yet" — PGRST202 ("Could not
 * find the function"), 42883 (undefined_function), or 42P01
 * (undefined_table), the errors PostgREST/Postgres return for a proposed
 * RPC or table from STEP8_SCHEMA_GAPS_DESIGN.md that hasn't been
 * implemented. Used to turn a raw Postgrest error into the honest "this
 * needs database changes that haven't been authorized yet" message,
 * rather than a confusing raw SQL error reaching the person using the app.
 */
export function isMissingSchemaError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  if (error.code === "PGRST202" || error.code === "42883" || error.code === "42P01") return true;
  const msg = error.message?.toLowerCase() ?? "";
  return (
    msg.includes("could not find the function") ||
    msg.includes("does not exist") ||
    msg.includes("schema cache")
  );
}

export const MISSING_SCHEMA_MESSAGE =
  "This action needs a database function that is only a proposed design " +
  "(see security/design/) and has not been authorized or written as real " +
  "SQL yet. The interface is ready; the backing database change is not.";
