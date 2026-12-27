// Random numbers: the same sequence as Python's `random` for the same seed, so that a game run here and in xtalk_py with
// one seed can be compared frame by frame.
const mt = new Uint32Array(624)
let at = 625

function initGen(s: number) {
  mt[0] = s >>> 0
  for (let i = 1; i < 624; i++) mt[i] = (Math.imul(1812433253, mt[i - 1] ^ (mt[i - 1] >>> 30)) + i) >>> 0
  at = 624
}
export function seed(n: number) {
  let b = BigInt(Math.abs(Math.trunc(n)))
  const key: number[] = []
  do { key.push(Number(b & 0xffffffffn)); b >>= 32n } while (b > 0n)
  initGen(19650218)
  let i = 1, j = 0
  for (let k = Math.max(624, key.length); k; k--) {
    mt[i] = ((mt[i] ^ Math.imul(mt[i - 1] ^ (mt[i - 1] >>> 30), 1664525)) + key[j] + j) >>> 0
    if (++i >= 624) { mt[0] = mt[623]; i = 1 }
    if (++j >= key.length) j = 0
  }
  for (let k = 623; k; k--) {
    mt[i] = ((mt[i] ^ Math.imul(mt[i - 1] ^ (mt[i - 1] >>> 30), 1566083941)) - i) >>> 0
    if (++i >= 624) { mt[0] = mt[623]; i = 1 }
  }
  mt[0] = 0x80000000
}
function next32(): number {
  if (at > 624) seed(Math.floor(Math.random() * 2 ** 48))
  if (at === 624) {
    for (let k = 0; k < 624; k++) {
      const y = (mt[k] & 0x80000000) | (mt[(k + 1) % 624] & 0x7fffffff)
      mt[k] = mt[(k + 397) % 624] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0)
    }
    at = 0
  }
  let y = mt[at++]
  y ^= y >>> 11
  y ^= (y << 7) & 0x9d2c5680
  y ^= (y << 15) & 0xefc60000
  return (y ^ (y >>> 18)) >>> 0
}
// a whole number from 1 to n (Python's randint(1, n))
export function random1(n: number): number {
  let bits = 0
  for (let x = n; x >= 1; x = Math.floor(x / 2)) bits++
  for (;;) {
    let r: number
    if (bits <= 32) r = bits === 0 ? 0 : next32() >>> (32 - bits)
    else { const lo = next32(); r = (next32() >>> (64 - bits)) * 4294967296 + lo }
    if (r < n) return r + 1
  }
}
