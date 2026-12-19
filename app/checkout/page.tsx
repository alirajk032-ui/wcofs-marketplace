import { isSupabaseConfigured } from "@/lib/supabase/client";
import SupabaseGate from "@/components/SupabaseGate";
import { listCurrencies } from "@/lib/api/catalog";
import CheckoutClient from "@/components/CheckoutClient";

export default async function CheckoutPage() {
  const connected = isSupabaseConfigured();

  if (!connected) {
    return (
      <div className="container-page py-8">
        <SupabaseGate feature="Checkout">
          <div />
        </SupabaseGate>
      </div>
    );
  }

  const { data: currencies } = await listCurrencies();

  return <CheckoutClient currencies={currencies ?? []} />;
}
