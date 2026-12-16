"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useCart } from "@/lib/cart";
import { isSupabaseConfigured } from "@/lib/supabase/client";
import SupabaseGate from "@/components/SupabaseGate";

export default function CheckoutPage() {
  const { lines, subtotal, clear } = useCart();
  const [status, setStatus] = useState<"idle" | "submitting" | "error">("idle");
  const [errorMessage, setErrorMessage] = useState("");
  const router = useRouter();
  const connected = isSupabaseConfigured();

  async function handlePlaceOrder() {
    setStatus("submitting");
    setErrorMessage("");
    try {
      const res = await fetch("/api/orders/place", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lines: lines.map((l) => ({ product_id: l.product_id, quantity: l.quantity })),
        }),
      });
      const body = await res.json();
      if (!res.ok) {
        setStatus("error");
        setErrorMessage(body.error ?? "Could not place order.");
        return;
      }
      clear();
      router.push(`/account/orders`);
    } catch {
      setStatus("error");
      setErrorMessage("Network error. Please try again.");
    }
  }

  if (!connected) {
    return (
      <div className="container-page py-8">
        <SupabaseGate feature="Checkout">
          <div />
        </SupabaseGate>
      </div>
    );
  }

  return (
    <div className="container-page max-w-lg py-8">
      <h1 className="font-heading mb-6 text-2xl font-bold">Checkout</h1>
      <div className="card p-4">
        <ul className="divide-y divide-slate-100 text-sm">
          {lines.map((l) => (
            <li key={l.product_id} className="flex justify-between py-2">
              <span>
                {l.title} × {l.quantity}
              </span>
              <span>{(l.unit_price * l.quantity).toFixed(2)}</span>
            </li>
          ))}
        </ul>
        <div className="mt-2 flex justify-between border-t border-slate-100 pt-2 font-semibold">
          <span>Total</span>
          <span>{subtotal.toFixed(2)}</span>
        </div>
      </div>

      <p className="mt-4 text-xs text-slate-500">
        Payment integration is not connected yet (see Rule 8). Placing this
        order will create a real <code>pending_payment</code> order row via
        the existing <code>place_order</code> function; it will not charge
        any payment provider until one is selected and connected.
      </p>

      {status === "error" && (
        <p className="mt-2 text-sm text-red-600">{errorMessage}</p>
      )}

      <button
        className="btn-primary mt-4 w-full"
        disabled={lines.length === 0 || status === "submitting"}
        onClick={handlePlaceOrder}
      >
        {status === "submitting" ? "Placing order..." : "Place order"}
      </button>
    </div>
  );
}
