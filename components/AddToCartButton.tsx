"use client";

import { useState } from "react";
import { useCart } from "@/lib/cart";
import type { Product } from "@/lib/types/database";

export default function AddToCartButton({ product }: { product: Product }) {
  const { addLine } = useCart();
  const [added, setAdded] = useState(false);

  return (
    <button
      className="btn-primary"
      onClick={() => {
        addLine({
          product_id: product.id,
          title: product.title,
          unit_price: Number(product.price),
          currency_code: product.currency_code,
        });
        setAdded(true);
        setTimeout(() => setAdded(false), 1500);
      }}
    >
      {added ? "Added to cart" : "Add to cart"}
    </button>
  );
}
