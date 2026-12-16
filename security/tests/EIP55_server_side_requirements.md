# EIP-55 address checksum: what the server must do (ERC20 / BEP20 withdrawals)

**Status: requirement document. Nothing in the database enforces this today.**

## The gap (confirmed by reading the code and by tests)
- `private.is_valid_usdt_address()` checks EVM addresses only for: `0x` + 40 hex characters, and not the all-zero address.
- It does **not** verify the EIP-55 mixed-case checksum, because EIP-55 needs Keccak-256. PostgreSQL has no Keccak-256 (its `sha3-256` is a different function; pgcrypto has none).
- Result: a mistyped EVM address (one wrong character) that is still valid hex is accepted. Funds sent to it are not recoverable.
- Tron (TRC20) addresses are different: base58check, **verified inside the database** (tested: known address accepted; one-character typo, swapped characters, wrong prefix, too short, EVM address on Tron network all rejected).

## Why "just check it in the Edge Function" is not enough yet
`public.request_withdrawal()` is granted to `authenticated`. Any logged-in seller can call it directly through the API and skip your Edge Function. So a server-side check only protects you if **one** of these is also true:

| Option | What it means | Needs SQL change? |
|---|---|---|
| A (recommended) | Add a column such as `address_checksum_verified_at` on `withdrawal_requests`. A server job (service_role) computes EIP-55 and sets it. `review_withdrawal('approve')` refuses unless it is set for ERC20/BEP20. | Yes (new migration, not written) |
| B | Revoke `EXECUTE` on `request_withdrawal` from `authenticated`; only an Edge Function (service_role) may call it, and it passes the user id explicitly. | Yes (function signature change) |
| C | Implement Keccak-256 in PL/pgSQL (slow, large, must itself be tested). | Yes |
| D (weakest) | Finance reviewer checks the address by eye and on a block explorer before approving. | No |

## Rules a server-side caller must implement
1. Match `^0x[0-9a-fA-F]{40}$`; reject otherwise.
2. Reject the zero address (the database also does this).
3. If the address has **both** upper and lower case letters: compute the EIP-55 checksum form and require an exact match. Mismatch = reject, tell the user "address checksum is wrong, re-copy it".
4. If it is **all lower-case or all upper-case**: it carries no checksum and cannot be verified. Policy decision needed (not made by me): reject, or accept only after an explicit "I confirm this address" step and a small test transfer.
5. Never "fix" the case silently and store the corrected string; reject and ask the user, or store the user's original plus the verified flag.
6. Log the outcome (address redacted) without storing the address in audit metadata.
7. Use a maintained library (`viem` `isAddress(addr, {strict:true})`, or `ethers` `getAddress`) in production.

## What I verified
`tools/eip55_reference.py` is a dependency-free Python reference. Its self-test passes: Keccak-256 known answers, the four official EIP-55 test vectors, and rejection of a one-character typo, a swapped pair and a single case flip. It shows the check is implementable; it is **not** a production library and has not been connected to any server.

Note: the sample address used in the SQL tests (`0x5290...9EE7`) is all-uppercase-letters, so by rule 4 it has no verifiable checksum.
