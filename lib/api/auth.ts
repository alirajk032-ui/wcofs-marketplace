import { getServerSupabase } from "@/lib/supabase/server";
import type { AdminRole } from "@/lib/types/database";

export async function getCurrentProfile() {
  const supabase = getServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { data: profile } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", user.id)
    .single();

  return profile ?? null;
}

/**
 * There is no "role" column anywhere in the frozen schema (see
 * lib/types/database.ts). Admin/reviewer/moderator roles live in
 * admin_roles, one row per (user_id, role); a signed-in user may select
 * their own rows (admin_roles_select policy: user_id = auth.uid() OR
 * has_role('super_admin')). This is how the app determines what staff UI
 * to show — there is no single "isAdmin" boolean in this schema.
 */
export async function getMyAdminRoles(): Promise<AdminRole[]> {
  const supabase = getServerSupabase();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];

  const { data } = await supabase.from("admin_roles").select("role").eq("user_id", user.id);
  return (data ?? []).map((r) => r.role as AdminRole);
}

export function hasRole(roles: AdminRole[], role: AdminRole): boolean {
  return roles.includes(role) || roles.includes("super_admin");
}

export async function signUpWithEmail(email: string, password: string) {
  const supabase = getServerSupabase();
  return supabase.auth.signUp({ email, password });
}

export async function signInWithEmail(email: string, password: string) {
  const supabase = getServerSupabase();
  return supabase.auth.signInWithPassword({ email, password });
}

export async function signOut() {
  const supabase = getServerSupabase();
  return supabase.auth.signOut();
}
