"use client";

import Link from "next/link";
import { useCart } from "@/lib/cart";

export default function CartPage() {
  const { lines, removeLine, setQuantity, subtotal } = useCart();

  if (lines.length === 0) {
    return (
      <div className="container-page py-16 text-center">
        <p className="text-slate-600">Your cart is empty.</p>
        <Link href="/shop" className="btn-primary mt-4 inline-flex">
          Browse products
        </Link>
      </div>
    );
  }

  return (
    <div className="container-page py-8">
      <h1 className="font-heading mb-6 text-2xl font-bold">Your cart</h1>
      <div className="card divide-y divide-slate-100">
        {lines.map((line) => (
          <div key={line.product_id} className="flex items-center gap-4 p-4">
            <div className="flex-1">
              <p className="text-sm font-medium text-slate-900">{line.title}</p>
              <p className="text-xs text-slate-500">
                {line.unit_price} {line.currency_code} each
              </p>
            </div>
            <input
              type="number"
              min={0}
              value={line.quantity}
              onChange={(e) => setQuantity(line.product_id, Number(e.target.value))}
              className="w-16 rounded-md border border-slate-300 px-2 py-1 text-sm"
            />
            <button
              onClick={() => removeLine(line.product_id)}
              className="text-xs font-medium text-red-600 hover:underline"
            >
              Remove
            </button>
          </div>
        ))}
      </div>
      <div className="mt-6 flex items-center justify-between">
        <p className="text-lg font-semibold">Subtotal: {subtotal.toFixed(2)}</p>
        <Link href="/checkout" className="btn-primary">
          Checkout
        </Link>
      </div>
    </div>
  );
}
