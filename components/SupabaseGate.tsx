import { isSupabaseConfigured } from "@/lib/supabase/client";
import type { ReactNode } from "react";

/**
 * Wraps any part of the UI that genuinely cannot function without a real
 * Supabase connection. When not connected, it renders an honest, clearly
 * labelled placeholder instead of a dead or fake-looking control, per
 * Rule 2 ("No dead buttons or pretend functionality") and Rule 8 ("Clearly
 * identify anything that cannot function until Supabase ... is connected").
 */
export default function SupabaseGate({
  children,
  feature,
}: {
  children: ReactNode;
  feature: string;
}) {
  if (isSupabaseConfigured()) {
    return <>{children}</>;
  }
  return (
    <div className="card flex flex-col items-center gap-2 border-dashed p-8 text-center">
      <span className="badge-blocked">Needs Supabase connection</span>
      <p className="max-w-sm text-sm text-slate-600">
        {feature} will work once this project is connected to a real Supabase
        database. It is not implemented as a fake demo — the code is
        written and calls the real API, it just has nothing to talk to yet.
      </p>
    </div>
  );
}
