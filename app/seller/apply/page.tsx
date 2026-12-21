"use client";

import { useState } from "react";
import { getBrowserSupabase, isSupabaseConfigured } from "@/lib/supabase/client";
import SupabaseGate from "@/components/SupabaseGate";

export default function SellerApplyPage() {
  const connected = isSupabaseConfigured();
  const [shopName, setShopName] = useState("");
  const [countryCode, setCountryCode] = useState("");
  const [mainCategory, setMainCategory] = useState("");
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
      // Real insert grant: only (applicant_id, shop_name, country_code,
      // main_category) — status defaults to 'submitted', and a unique
      // index allows only one open application per user at a time.
      const { error } = await supabase.from("seller_applications").insert({
        applicant_id: user.id,
        shop_name: shopName,
        country_code: countryCode.toUpperCase(),
        main_category: mainCategory,
      });
      if (error) {
        setError(
          error.code === "23505"
            ? "You already have an application in review."
            : error.message
        );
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
          A seller reviewer will review your application. Note: approving
          it and creating your seller account is a step the frozen
          database doesn&apos;t yet have a function for (see
          NOT_IMPLEMENTED_YET.md) — this app honestly cannot promise when
          that will happen.
        </p>
      </div>
    );
  }

  return (
    <div className="container-page max-w-md py-16">
      <h1 className="font-heading mb-6 text-2xl font-bold">Apply to sell on WCOFS</h1>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="mb-1 block text-sm font-medium">Shop name</label>
          <input
            required
            minLength={3}
            maxLength={80}
            value={shopName}
            onChange={(e) => setShopName(e.target.value)}
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="mb-1 block text-sm font-medium">Country code (2 letters)</label>
          <input
            required
            minLength={2}
            maxLength={2}
            placeholder="e.g. KH, US, BD"
            value={countryCode}
            onChange={(e) => setCountryCode(e.target.value)}
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm uppercase"
          />
        </div>
        <div>
          <label className="mb-1 block text-sm font-medium">Main category</label>
          <input
            required
            minLength={2}
            maxLength={60}
            value={mainCategory}
            onChange={(e) => setMainCategory(e.target.value)}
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
