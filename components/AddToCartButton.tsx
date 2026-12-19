"use client";

import { useState } from "react";
import { useCart } from "@/lib/cart";
import type { Product } from "@/lib/types/database";

export default function AddToCartButton({
  product,
}: {
  product: Pick<Product, "id" | "name" | "base_price_usdt">;
}) {
  const { addLine } = useCart();
  const [added, setAdded] = useState(false);

  return (
    <button
      className="btn-primary"
      onClick={() => {
        addLine({
          product_id: product.id,
          name: product.name,
          unit_price_usdt: Number(product.base_price_usdt),
        });
        setAdded(true);
        setTimeout(() => setAdded(false), 1500);
      }}
    >
      {added ? "Added to cart" : "Add to cart"}
    </button>
  );
}
