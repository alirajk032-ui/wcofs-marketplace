"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useCart } from "@/lib/cart";
import type { Currency } from "@/lib/types/database";

export default function CheckoutClient({ currencies }: { currencies: Currency[] }) {
  const { lines, subtotal, clear } = useCart();
  const [displayCurrency, setDisplayCurrency] = useState(currencies[0]?.code ?? "USD");
  const [status, setStatus] = useState<"idle" | "submitting" | "error">("idle");
  const [errorMessage, setErrorMessage] = useState("");
  const router = useRouter();

  async function handlePlaceOrder() {
    setStatus("submitting");
    setErrorMessage("");
    try {
      const res = await fetch("/api/orders/place", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lines: lines.map((l) => ({ product_id: l.product_id, quantity: l.quantity })),
          displayCurrency,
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

  return (
    <div className="container-page max-w-lg py-8">
      <h1 className="font-heading mb-6 text-2xl font-bold">Checkout</h1>
      <div className="card p-4">
        <ul className="divide-y divide-slate-100 text-sm">
          {lines.map((l) => (
            <li key={l.product_id} className="flex justify-between py-2">
              <span>
                {l.name} × {l.quantity}
              </span>
              <span>{(l.unit_price_usdt * l.quantity).toFixed(2)}</span>
            </li>
          ))}
        </ul>
        <div className="mt-2 flex justify-between border-t border-slate-100 pt-2 font-semibold">
          <span>Total</span>
          <span>{subtotal.toFixed(2)} USDT</span>
        </div>
      </div>

      <div className="mt-4">
        <label className="mb-1 block text-sm font-medium">Display / payment currency</label>
        <select
          value={displayCurrency}
          onChange={(e) => setDisplayCurrency(e.target.value)}
          className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
        >
          {currencies.length === 0 && <option value="USD">USD</option>}
          {currencies.map((c) => (
            <option key={c.code} value={c.code}>
              {c.code} — {c.name}
            </option>
          ))}
        </select>
        <p className="mt-1 text-xs text-slate-500">
          The real total and exchange rate are computed server-side by
          place_order() at the moment you submit — nothing here is a final
          price quote.
        </p>
      </div>

      <p className="mt-4 text-xs text-slate-500">
        Payment integration is not connected yet (see Rule 8). Placing this
        order will create a real <code>pending_payment</code> order row via
        the existing <code>place_order</code> function; it will not charge
        any payment provider until one is selected and connected.
      </p>

      {status === "error" && <p className="mt-2 text-sm text-red-600">{errorMessage}</p>}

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
