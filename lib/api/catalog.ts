import { getServerSupabase } from "@/lib/supabase/server";

/** public.categories — readable by anon. */
export async function listCategories() {
  const supabase = getServerSupabase();
  return supabase
    .from("categories")
    .select("id, slug, name")
    .eq("is_active", true)
    .order("sort_order");
}

/**
 * Public catalog read. The real RLS policy `products_public_read` already
 * restricts anon/authenticated reads to `status = 'approved'` rows of
 * active sellers, so this query relies on that rather than re-filtering —
 * but the authenticated/anon column grant also excludes `moderated_by`,
 * so the column list below must never request it.
 */
const PUBLIC_PRODUCT_COLUMNS =
  "id, seller_id, category_id, name, description, base_price_usdt, listing_currency, listing_amount_minor, stock, status, created_at, updated_at";

export async function listApprovedProducts(opts?: { search?: string; categoryId?: string; limit?: number }) {
  const supabase = getServerSupabase();
  let query = supabase
    .from("products")
    .select(PUBLIC_PRODUCT_COLUMNS)
    .order("created_at", { ascending: false })
    .limit(opts?.limit ?? 24);

  if (opts?.search) query = query.ilike("name", `%${opts.search}%`);
  if (opts?.categoryId) query = query.eq("category_id", opts.categoryId);
  return query;
}

export async function getProduct(id: string) {
  const supabase = getServerSupabase();
  // moderation_note included here: an authenticated viewer (any signed-in
  // user, per the real column grant) may read it even on someone else's
  // product — it's documented in the schema as intentionally non-internal.
  return supabase
    .from("products")
    .select(
      "id, seller_id, category_id, name, description, base_price_usdt, listing_currency, listing_amount_minor, stock, status, moderation_note, moderated_at, created_at, updated_at"
    )
    .eq("id", id)
    .single();
}

export async function listCurrencies() {
  const supabase = getServerSupabase();
  return supabase.from("currencies").select("code, name, minor_digits").order("code");
}
