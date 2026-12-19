"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { getBrowserSupabase, isSupabaseConfigured } from "@/lib/supabase/client";
import SupabaseGate from "@/components/SupabaseGate";

/**
 * useSearchParams() opts a page out of static rendering unless wrapped in
 * its own <Suspense> boundary (Next.js App Router requirement — without
 * this, `next build`'s static export of /login fails with "useSearchParams()
 * should be wrapped in a suspense boundary"). LoginForm is the part that
 * actually needs the search params (reading ?redirectTo=); everything else
 * stays in the outer component.
 */
export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginForm />
    </Suspense>
  );
}

function LoginForm() {
  const connected = isSupabaseConfigured();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const router = useRouter();
  const params = useSearchParams();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      const supabase = getBrowserSupabase();
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) {
        setError(error.message);
        return;
      }
      router.push(params.get("redirectTo") ?? "/account");
      router.refresh();
    } finally {
      setLoading(false);
    }
  }

  if (!connected) {
    return (
      <div className="container-page max-w-sm py-16">
        <SupabaseGate feature="Sign in">
          <div />
        </SupabaseGate>
      </div>
    );
  }

  return (
    <div className="container-page max-w-sm py-16">
      <h1 className="font-heading mb-6 text-2xl font-bold">Sign in</h1>
      <form onSubmit={handleSubmit} className="space-y-4">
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
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <button type="submit" disabled={loading} className="btn-primary w-full">
          {loading ? "Signing in..." : "Sign in"}
        </button>
      </form>
      <p className="mt-4 text-sm text-slate-600">
        No account? <Link href="/register" className="text-brand-600 underline">Register</Link>
      </p>
    </div>
  );
}
