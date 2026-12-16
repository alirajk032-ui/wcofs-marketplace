import { getServerSupabase } from "@/lib/supabase/server";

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
