"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { checkEip55 } from "@/lib/eip55";

type Network = "TRC20" | "BEP20" | "ERC20";

export default function WithdrawalForm({ sellerId }: { sellerId: string }) {
  const [amount, setAmount] = useState("");
  const [network, setNetwork] = useState<Network>("TRC20");
  const [address, setAddress] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const router = useRouter();

  // Live EIP-55 feedback for BEP20/ERC20, computed entirely client-side by
  // the same lib/eip55.ts worker the server uses — no network round trip
  // needed just to check a checksum.
  const eip55 = useMemo(() => {
    if (network === "TRC20" || !/^0x[0-9a-fA-F]{40}$/.test(address.trim())) return null;
    try {
      return checkEip55(address);
    } catch {
      return null;
    }
  }, [network, address]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/withdrawals/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sellerId, amount_usdt: amount, network, destination_address: address }),
      });
      const body = await res.json();
      if (!res.ok) {
        setError(body.error ?? "Could not request withdrawal.");
        return;
      }
      setAmount("");
      setAddress("");
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="card space-y-3 p-4">
      <h2 className="font-semibold">Request a withdrawal</h2>
      <p className="text-xs text-slate-500">
        Calls the real <code>request_withdrawal</code> function. The
        database checks address format only — the EIP-55 mixed-case
        checksum (for BEP20/ERC20) is checked here, client- and
        server-side, by a from-scratch Keccak-256 worker
        (<code>lib/eip55.ts</code>), since Postgres has no Keccak-256.
      </p>
      <div className="flex gap-2">
        <input
          required
          type="number"
          step="0.000001"
          placeholder="Amount (USDT)"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
        />
        <select
          value={network}
          onChange={(e) => setNetwork(e.target.value as Network)}
          className="rounded-md border border-slate-300 px-3 py-2 text-sm"
        >
          <option value="TRC20">TRC20</option>
          <option value="BEP20">BEP20</option>
          <option value="ERC20">ERC20</option>
        </select>
      </div>
      <input
        required
        placeholder={network === "TRC20" ? "T... (base58check)" : "0x... (40 hex chars)"}
        value={address}
        onChange={(e) => setAddress(e.target.value)}
        className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
      />
      {eip55?.verdict === "invalid" && (
        <p className="text-sm text-red-600">
          This address&apos;s mixed-case checksum doesn&apos;t match (EIP-55) — likely a
          typo. Expected: <code className="break-all">{eip55.checksummed}</code>
        </p>
      )}
      {eip55?.verdict === "all_lowercase_or_uppercase" && (
        <p className="text-sm text-amber-700">
          This address has no case information, so EIP-55 can&apos;t confirm or
          deny it. Double-check it before continuing. Checksummed form:{" "}
          <code className="break-all">{eip55.checksummed}</code>
        </p>
      )}
      {eip55?.verdict === "verified" && (
        <p className="text-sm text-green-700">Checksum verified (EIP-55).</p>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}
      <button type="submit" disabled={loading} className="btn-primary">
        {loading ? "Requesting..." : "Request withdrawal"}
      </button>
    </form>
  );
}
