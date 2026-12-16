"use client";

import { useCart } from "@/lib/cart";

export default function CartBadge() {
  const { lines } = useCart();
  const count = lines.reduce((n, l) => n + l.quantity, 0);
  if (count === 0) return null;
  return (
    <span className="absolute -right-3 -top-2 flex h-5 w-5 items-center justify-center rounded-full bg-brand-500 text-[10px] font-bold text-white">
      {count}
    </span>
  );
}
