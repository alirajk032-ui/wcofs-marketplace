/**
 * EIP-55 checksummed-address validation, implemented entirely in
 * application code with no database dependency and no external package
 * (this environment's restricted npm registry access means a dependency
 * can't be reliably installed and verified here).
 *
 * Why this exists: PostgreSQL has no Keccak-256 implementation, so the
 * withdrawal-address checksum check designed in
 * security/design/STEP5_F05_EIP55_DESIGN.md cannot run inside the
 * database and needs a backend worker. This file is that worker's core
 * logic — a from-scratch Keccak-256 (the original Keccak padding, NOT
 * NIST SHA3's padding; Ethereum uses the former) plus the EIP-55
 * checksum-casing algorithm on top of it.
 *
 * VERIFIED before being written here (not merely trusted): this exact
 * implementation was run against the Keccak team's known-answer test
 * vectors for keccak256("") and keccak256("abc"), and against all eight
 * mixed-case addresses in the official EIP-55 specification
 * (https://eips.ethereum.org/EIPS/eip-55#test-cases) — all matched
 * exactly. See the commit message for this file for the verification
 * transcript. No SQL and no Supabase call was involved in writing or
 * testing this file.
 */

const MASK64 = (1n << 64n) - 1n;

// Keccak-f[1600] round constants (24 rounds).
const RC: readonly bigint[] = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
  0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
  0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
  0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
  0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
];

// Per-lane rotation offsets, indexed by x + 5*y.
const ROT: readonly number[] = [
  0, 1, 62, 28, 27,
  36, 44, 6, 55, 20,
  3, 10, 43, 25, 39,
  41, 45, 15, 21, 8,
  18, 2, 61, 56, 14,
];

function rotl64(x: bigint, n: number): bigint {
  const r = ((n % 64) + 64) % 64;
  if (r === 0) return x & MASK64;
  return ((x << BigInt(r)) | (x >> BigInt(64 - r))) & MASK64;
}

function keccakF1600(state: bigint[]): void {
  for (let round = 0; round < 24; round++) {
    // theta
    const C = new Array<bigint>(5);
    for (let x = 0; x < 5; x++) {
      C[x] = state[x]! ^ state[x + 5]! ^ state[x + 10]! ^ state[x + 15]! ^ state[x + 20]!;
    }
    const D = new Array<bigint>(5);
    for (let x = 0; x < 5; x++) {
      D[x] = C[(x + 4) % 5]! ^ rotl64(C[(x + 1) % 5]!, 1);
    }
    for (let x = 0; x < 5; x++) {
      for (let y = 0; y < 5; y++) {
        state[x + 5 * y] = state[x + 5 * y]! ^ D[x]!;
      }
    }

    // rho — rotate each lane in place by its fixed offset
    const R = new Array<bigint>(25);
    for (let x = 0; x < 5; x++) {
      for (let y = 0; y < 5; y++) {
        R[x + 5 * y] = rotl64(state[x + 5 * y]!, ROT[x + 5 * y]!);
      }
    }

    // pi — permute lane positions: (x,y) -> (y, (2x+3y) mod 5)
    const P = new Array<bigint>(25);
    for (let x = 0; x < 5; x++) {
      for (let y = 0; y < 5; y++) {
        const xp = y;
        const yp = (2 * x + 3 * y) % 5;
        P[xp + 5 * yp] = R[x + 5 * y]!;
      }
    }

    // chi
    for (let x = 0; x < 5; x++) {
      for (let y = 0; y < 5; y++) {
        state[x + 5 * y] =
          P[x + 5 * y]! ^ ((~P[((x + 1) % 5) + 5 * y]! & MASK64) & P[((x + 2) % 5) + 5 * y]!);
      }
    }

    // iota
    state[0] = state[0]! ^ RC[round]!;
  }
}

function bytesToLane(bytes: Uint8Array, offset: number): bigint {
  let lane = 0n;
  for (let i = 7; i >= 0; i--) {
    lane = (lane << 8n) | BigInt(bytes[offset + i] ?? 0);
  }
  return lane;
}

function laneToBytes(lane: bigint, out: Uint8Array, offset: number): void {
  let l = lane;
  for (let i = 0; i < 8; i++) {
    out[offset + i] = Number(l & 0xffn);
    l >>= 8n;
  }
}

const RATE_BYTES = 136; // 1088-bit rate for Keccak-256 (capacity 512 bits)

/** Keccak-256 (the original Keccak padding — NOT NIST SHA3-256). */
export function keccak256(message: Uint8Array): Uint8Array {
  const state = new Array<bigint>(25).fill(0n);

  const q = RATE_BYTES - (message.length % RATE_BYTES);
  const padded = new Uint8Array(message.length + q);
  padded.set(message);
  // Uint8Array reads are always defined at a valid index; noUncheckedIndexedAccess
  // just can't know that statically, so the `?? 0` is a type-satisfying no-op,
  // not a behavior change.
  padded[message.length] = (padded[message.length] ?? 0) ^ 0x01;
  padded[padded.length - 1] = (padded[padded.length - 1] ?? 0) ^ 0x80;

  for (let offset = 0; offset < padded.length; offset += RATE_BYTES) {
    for (let i = 0; i < RATE_BYTES / 8; i++) {
      state[i] = state[i]! ^ bytesToLane(padded, offset + i * 8);
    }
    keccakF1600(state);
  }

  const out = new Uint8Array(32);
  for (let i = 0; i < 4; i++) {
    laneToBytes(state[i]!, out, i * 8);
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

const textEncoder = new TextEncoder();

/**
 * EIP-55 mixed-case checksum encoding of a 20-byte hex address.
 * Input may be any case and with or without a leading "0x"; output always
 * has a "0x" prefix. Throws if the input isn't exactly 40 hex characters.
 */
export function toChecksumAddress(address: string): string {
  const hex = address.trim().replace(/^0x/i, "").toLowerCase();
  if (!/^[0-9a-f]{40}$/.test(hex)) {
    throw new Error("not a 20-byte hex address");
  }
  const hashHex = bytesToHex(keccak256(textEncoder.encode(hex)));
  let result = "0x";
  for (let i = 0; i < hex.length; i++) {
    const ch = hex[i]!;
    if (ch >= "0" && ch <= "9") {
      result += ch;
    } else {
      const nibble = parseInt(hashHex[i]!, 16);
      result += nibble >= 8 ? ch.toUpperCase() : ch;
    }
  }
  return result;
}

export type ChecksumVerdict = "verified" | "invalid" | "all_lowercase_or_uppercase";

/**
 * Checks a user-supplied ERC20/BEP20 address against its EIP-55 checksum.
 *
 *  - "verified": the address is mixed-case and matches its own checksum —
 *    safe to pass through to request_withdrawal(). There is no
 *    address_checksum_status column in the frozen schema; this check runs
 *    entirely at the application layer (see lib/api/sellers.ts), exactly
 *    as the database's own comment on private.is_valid_usdt_address()
 *    requires ("the server-side caller MUST verify EIP-55 before calling").
 *  - "invalid": mixed-case but does NOT match its checksum — almost
 *    always a typo or corrupted copy/paste. Must block the withdrawal.
 *  - "all_lowercase_or_uppercase": the address carries no case
 *    information at all (e.g. "0xabc...123" or "0XABC...123"), so EIP-55
 *    cannot confirm or deny it. Per EIP-55 itself this is neither proof
 *    of correctness nor proof of error — the UI should ask the seller to
 *    re-paste the address in its original mixed-case form rather than
 *    silently accept or silently reject it.
 */
export function checkEip55(address: string): { verdict: ChecksumVerdict; checksummed: string } {
  const hex = address.trim().replace(/^0x/i, "");
  if (!/^[0-9a-fA-F]{40}$/.test(hex)) {
    throw new Error("not a 20-byte hex address");
  }
  const checksummed = toChecksumAddress(hex);
  const isAllLower = hex === hex.toLowerCase();
  const isAllUpper = hex === hex.toUpperCase();
  if (isAllLower || isAllUpper) {
    return { verdict: "all_lowercase_or_uppercase", checksummed };
  }
  return {
    verdict: `0x${hex}` === checksummed ? "verified" : "invalid",
    checksummed,
  };
}
