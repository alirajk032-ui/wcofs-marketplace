"use client";

/**
 * Client-side cart context. The cart itself is pure front-end state
 * (localStorage-backed, per-browser) until checkout, at which point it is
 * submitted as a real `place_order` call (lib/api/orders.ts) against the
 * real product ids/prices — the server re-validates price and stock, so
 * the cart here is a convenience, never the source of truth for money.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

// All prices in the frozen schema are base_price_usdt — there is no
// per-product currency_code column. The buyer picks a display currency
// only at checkout (place_order's p_display_currency); the cart itself
// always deals in USDT.
export interface CartLine {
  product_id: string;
  name: string;
  unit_price_usdt: number;
  quantity: number;
}

interface CartContextValue {
  lines: CartLine[];
  addLine: (line: Omit<CartLine, "quantity">, quantity?: number) => void;
  removeLine: (productId: string) => void;
  setQuantity: (productId: string, quantity: number) => void;
  clear: () => void;
  subtotal: number;
}

const CartContext = createContext<CartContextValue | null>(null);
const STORAGE_KEY = "wcofs.cart.v1";

export function CartProvider({ children }: { children: ReactNode }) {
  const [lines, setLines] = useState<CartLine[]>([]);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) setLines(JSON.parse(raw));
    } catch {
      // Private browsing / blocked storage: start with an empty cart
      // rather than crashing the page.
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(lines));
    } catch {
      // Ignore storage failures; cart simply won't persist this session.
    }
  }, [lines, hydrated]);

  const addLine = useCallback<CartContextValue["addLine"]>((line, quantity = 1) => {
    setLines((prev) => {
      const existing = prev.find((l) => l.product_id === line.product_id);
      if (existing) {
        return prev.map((l) =>
          l.product_id === line.product_id ? { ...l, quantity: l.quantity + quantity } : l
        );
      }
      return [...prev, { ...line, quantity }];
    });
  }, []);

  const removeLine = useCallback((productId: string) => {
    setLines((prev) => prev.filter((l) => l.product_id !== productId));
  }, []);

  const setQuantity = useCallback((productId: string, quantity: number) => {
    setLines((prev) =>
      quantity <= 0
        ? prev.filter((l) => l.product_id !== productId)
        : prev.map((l) => (l.product_id === productId ? { ...l, quantity } : l))
    );
  }, []);

  const clear = useCallback(() => setLines([]), []);

  const subtotal = useMemo(
    () => lines.reduce((sum, l) => sum + l.unit_price_usdt * l.quantity, 0),
    [lines]
  );

  return (
    <CartContext.Provider value={{ lines, addLine, removeLine, setQuantity, clear, subtotal }}>
      {children}
    </CartContext.Provider>
  );
}

export function useCart(): CartContextValue {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error("useCart must be used within <CartProvider>");
  return ctx;
}
