"use client";

import { useState } from "react";
import Link from "next/link";
import { getBrowserSupabase, isSupabaseConfigured } from "@/lib/supabase/client";
import SupabaseGate from "@/components/SupabaseGate";

export default function RegisterPage() {
  const connected = isSupabaseConfigured();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      const supabase = getBrowserSupabase();
      // The matching `profiles` row is created server-side by the real
      // private.handle_new_user() trigger on auth.users, and it inserts
      // ONLY `id` — display_name is NOT set from signUp's `options.data`
      // (that trigger never reads it). So if email confirmation is off and
      // a session comes back immediately, update display_name separately
      // (authenticated holds an UPDATE grant on it); otherwise it's left
      // for the user to set from "My account" after confirming their email.
      const { data, error } = await supabase.auth.signUp({ email, password });
      if (error) {
        setError(error.message);
        return;
      }
      if (data.session) {
        await supabase.from("profiles").update({ display_name: displayName }).eq("id", data.user!.id);
      }
      setDone(true);
    } finally {
      setLoading(false);
    }
  }

  if (!connected) {
    return (
      <div className="container-page max-w-sm py-16">
        <SupabaseGate feature="Registration">
          <div />
        </SupabaseGate>
      </div>
    );
  }

  if (done) {
    return (
      <div className="container-page max-w-sm py-16 text-center">
        <h1 className="font-heading mb-2 text-2xl font-bold">Check your email</h1>
        <p className="text-sm text-slate-600">
          We sent a confirmation link to {email}. Confirm it, then sign in.
        </p>
        <Link href="/login" className="btn-primary mt-4 inline-flex">
          Go to sign in
        </Link>
      </div>
    );
  }

  return (
    <div className="container-page max-w-sm py-16">
      <h1 className="font-heading mb-6 text-2xl font-bold">Create your account</h1>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="mb-1 block text-sm font-medium">Display name</label>
          <input
            required
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="mb-1 block text-sm font-medium">Email</label>
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="mb-1 block text-sm font-medium">Password</label>
          <input
            type="password"
            required
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <button type="submit" disabled={loading} className="btn-primary w-full">
          {loading ? "Creating account..." : "Create account"}
        </button>
      </form>
      <p className="mt-4 text-sm text-slate-600">
        Already have an account? <Link href="/login" className="text-brand-600 underline">Sign in</Link>
      </p>
    </div>
  );
}
