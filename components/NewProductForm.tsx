"use client";

import { useState } from "react";
import { getBrowserSupabase } from "@/lib/supabase/client";
import { useRouter } from "next/navigation";
import type { Category } from "@/lib/types/database";

export default function NewProductForm({
  sellerId,
  categories,
}: {
  sellerId: string;
  categories: Pick<Category, "id" | "name">[];
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("");
  const [categoryId, setCategoryId] = useState(categories[0]?.id ?? "");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const router = useRouter();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      const supabase = getBrowserSupabase();
      // The real insert policy (products_seller_insert) REQUIRES
      // status = 'draft' literally — there is currently no way to create
      // a product any other way, and no function exists yet to move it
      // out of draft (see NOT_IMPLEMENTED_YET.md).
      const { error } = await supabase.from("products").insert({
        seller_id: sellerId,
        category_id: categoryId || null,
        name,
        description,
        base_price_usdt: price,
        status: "draft",
      });
      if (error) {
        setError(error.message);
        return;
      }
      setName("");
      setDescription("");
      setPrice("");
      router.refresh();
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="card space-y-3 p-4">
      <h2 className="font-semibold">Create a product (draft)</h2>
      <p className="text-xs text-amber-700">
        This creates a real <code>draft</code> row. The frozen database has
        no live function yet to submit a draft for review or to approve
        one — a proposed design exists (see NOT_IMPLEMENTED_YET.md) and
        the button below calls it, but it will fail until that design is
        authorized and implemented as real SQL.
      </p>
      <input
        required
        minLength={3}
        maxLength={120}
        placeholder="Name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
      />
      <textarea
        placeholder="Description"
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        rows={3}
        maxLength={2000}
        className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
      />
      <div className="flex gap-2">
        <input
          required
          type="number"
          step="0.000001"
          min="0.000001"
          max="1000000"
          placeholder="Base price (USDT)"
          value={price}
          onChange={(e) => setPrice(e.target.value)}
          className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
        />
        <select
          value={categoryId}
          onChange={(e) => setCategoryId(e.target.value)}
          className="rounded-md border border-slate-300 px-3 py-2 text-sm"
        >
          {categories.length === 0 && <option value="">No categories yet</option>}
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <button type="submit" disabled={loading} className="btn-primary">
        {loading ? "Saving..." : "Save as draft"}
      </button>
    </form>
  );
}
