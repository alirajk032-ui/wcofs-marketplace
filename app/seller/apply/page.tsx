"use client";

import { useState } from "react";
import { getBrowserSupabase, isSupabaseConfigured } from "@/lib/supabase/client";
import SupabaseGate from "@/components/SupabaseGate";

export default function SellerApplyPage() {
  const connected = isSupabaseConfigured();
  const [businessName, setBusinessName] = useState("");
  const [status, setStatus] = useState<"idle" | "submitting" | "done" | "error">("idle");
  const [error, setError] = useState("");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setStatus("submitting");
    setError("");
    try {
      const supabase = getBrowserSupabase();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        setError("Please sign in first.");
        setStatus("error");
        return;
      }
      // Status starts "pending" — an admin must approve before the seller
      // can list products, per Rule ("Seller registration with Admin
      // approval") and the original seller_status enum.
      const { error } = await supabase
        .from("sellers")
        .insert({ profile_id: user.id, business_name: businessName, status: "pending" });
      if (error) {
        setError(error.message);
        setStatus("error");
        return;
      }
      setStatus("done");
    } catch {
      setError("Something went wrong.");
      setStatus("error");
    }
  }

  if (!connected) {
    return (
      <div className="container-page max-w-md py-16">
        <SupabaseGate feature="Seller applications">
          <div />
        </SupabaseGate>
      </div>
    );
  }

  if (status === "done") {
    return (
      <div className="container-page max-w-md py-16 text-center">
        <h1 className="font-heading mb-2 text-2xl font-bold">Application submitted</h1>
        <p className="text-sm text-slate-600">
          An admin will review your application. You'll be able to list
          products once approved.
        </p>
      </div>
    );
  }

  return (
    <div className="container-page max-w-md py-16">
      <h1 className="font-heading mb-6 text-2xl font-bold">Apply to sell on WCOFS</h1>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="mb-1 block text-sm font-medium">Business name</label>
          <input
            required
            value={businessName}
            onChange={(e) => setBusinessName(e.target.value)}
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <button type="submit" disabled={status === "submitting"} className="btn-primary w-full">
          {status === "submitting" ? "Submitting..." : "Submit application"}
        </button>
      </form>
    </div>
  );
}
