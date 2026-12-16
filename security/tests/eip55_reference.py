#!/usr/bin/env python3
"""Reference EIP-55 checksum validator (pure Python, no dependencies) + self-test vectors.
Purpose: shows what a SERVER-SIDE caller must verify for ERC20/BEP20 withdrawal addresses.
PostgreSQL has no Keccak-256 (sha3-256 is a different function), so the database cannot do this check.
NOT part of the database; NOT a production library - use a maintained one (ethers/viem/web3) in production."""
import sys

_RC = [0x0000000000000001,0x0000000000008082,0x800000000000808A,0x8000000080008000,0x000000000000808B,0x0000000080000001,
 0x8000000080008081,0x8000000000008009,0x000000000000008A,0x0000000000000088,0x0000000080008009,0x000000008000000A,
 0x000000008000808B,0x800000000000008B,0x8000000000008089,0x8000000000008003,0x8000000000008002,0x8000000000000080,
 0x000000000000800A,0x800000008000000A,0x8000000080008081,0x8000000000008080,0x0000000080000001,0x8000000080008008]
_ROT = [[0,36,3,41,18],[1,44,10,45,2],[62,6,43,15,61],[28,55,25,21,56],[27,20,39,8,14]]
M = (1 << 64) - 1
def _rol(x, n): n %= 64; return ((x << n) | (x >> (64 - n))) & M if n else x
def _f(A):
    for rc in _RC:
        C = [A[x][0]^A[x][1]^A[x][2]^A[x][3]^A[x][4] for x in range(5)]
        D = [C[(x-1)%5] ^ _rol(C[(x+1)%5], 1) for x in range(5)]
        A = [[A[x][y]^D[x] for y in range(5)] for x in range(5)]
        B = [[0]*5 for _ in range(5)]
        for x in range(5):
            for y in range(5): B[y][(2*x+3*y)%5] = _rol(A[x][y], _ROT[x][y])
        A = [[B[x][y] ^ ((~B[(x+1)%5][y]) & B[(x+2)%5][y]) for y in range(5)] for x in range(5)]
        A[0][0] ^= rc
    return A
def keccak256(data: bytes) -> bytes:
    rate = 136; p = bytearray(data); p.append(0x01)
    while len(p) % rate: p.append(0)
    p[-1] |= 0x80
    A = [[0]*5 for _ in range(5)]
    for off in range(0, len(p), rate):
        for i in range(rate // 8):
            A[i%5][i//5] ^= int.from_bytes(p[off+8*i:off+8*i+8], "little")
        A = _f(A)
    out = b"".join(A[i%5][i//5].to_bytes(8, "little") for i in range(4))
    return out[:32]
def to_checksum(addr: str) -> str:
    a = addr[2:].lower(); h = keccak256(a.encode()).hex()
    return "0x" + "".join(c.upper() if c.isalpha() and int(h[i], 16) >= 8 else c for i, c in enumerate(a))
def check(addr: str):
    """returns 'valid-checksummed' | 'valid-no-checksum (all lower/upper: NOT verifiable)' | 'invalid-checksum' | 'invalid-format'"""
    import re
    if not re.fullmatch(r"0x[0-9a-fA-F]{40}", addr or ""): return "invalid-format"
    body = addr[2:]
    if body == body.lower() or body == body.upper(): return "valid-no-checksum (all lower/upper: NOT verifiable)"
    return "valid-checksummed" if to_checksum(addr) == addr else "invalid-checksum"
VECTORS = [  # official EIP-55 test vectors
 "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed","0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359",
 "0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB","0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb"]
if __name__ == "__main__":
    assert keccak256(b"").hex() == "c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470", "keccak self-test"
    assert keccak256(b"abc").hex() == "4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45", "keccak self-test 2"
    bad = 0
    for v in VECTORS:
        assert check(v) == "valid-checksummed", v
        t = v[:5] + ("a" if v[5] != "a" else "b") + v[6:]            # one-character typo
        assert check(t) != "valid-checksummed", t
        sw = v[:6] + v[7] + v[6] + v[8:] if v[6] != v[7] else v  # swapped adjacent chars
        if sw != v: assert check(sw) != "valid-checksummed", sw
        k = next(i for i, c in enumerate(v[2:]) if c.isalpha()); flip = "0x" + "".join(c.swapcase() if i == k else c for i, c in enumerate(v[2:]))  # one case flip
        assert check(flip) == "invalid-checksum", flip
        assert check(v.lower()).startswith("valid-no-checksum")
    print("EIP-55 reference: all self-tests passed (keccak vectors, 4 official EIP-55 vectors, typo/swap/case-flip rejection)")
    if len(sys.argv) > 1:
        for a in sys.argv[1:]: print(a, "->", check(a))
