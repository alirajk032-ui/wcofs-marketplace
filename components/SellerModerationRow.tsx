import type { SellerApplicationFull } from "@/lib/types/database";

/**
 * Read-only by the database's own design: `reviewer_list_seller_applications`
 * (seller_reviewer/super_admin only) is the only way to read full
 * application rows, and there is no decision RPC anywhere in the frozen
 * schema to approve, reject, or turn an application into a `sellers` row.
 * See NOT_IMPLEMENTED_YET.md — this is a real, pre-existing gap, not
 * something this app works around with an invented function.
 */
export default function SellerModerationRow({
  application,
}: {
  application: SellerApplicationFull;
}) {
  return (
    <div className="card p-4">
      <div className="flex items-center justify-between">
        <div>
          <p className="font-medium">{application.shop_name}</p>
          <p className="text-xs text-slate-500">
            {application.country_code} &middot; {application.main_category}
          </p>
        </div>
        <span className="rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-medium text-brand-700">
          {application.status}
        </span>
      </div>
      {application.applicant_message && (
        <p className="mt-2 text-sm text-slate-600">{application.applicant_message}</p>
      )}
      <p className="mt-3 text-xs text-amber-700">
        No approve/reject action exists yet — the frozen schema has no decision
        RPC for seller applications.
      </p>
    </div>
  );
}
