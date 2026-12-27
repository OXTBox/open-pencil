// Binary values are text with one character a byte (0-255), as xtalk_py keeps them. Encodings and digests.
const LATIN = /^[\0-\xff]*$/
export const isBinary = (t: string) => LATIN.test(t)
export function fromBytes(b: Uint8Array): string {
  let s = ''
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192))
  return s
}
export const latin = (t: string) => { const b = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) b[i] = t.charCodeAt(i); return b }
export const utf8 = (t: string) => new TextEncoder().encode(t)
export const toBytes = (t: string) => isBinary(t) ? latin(t) : utf8(t)

const ENC: Record<string, string> = { 'utf-8': 'utf-8', utf8: 'utf-8', 'utf-16': 'utf-16le', utf16: 'utf-16le', native: 'latin1', ascii: 'ascii',
  'iso-8859-1': 'latin1', macroman: 'macintosh', 'windows-1252': 'windows-1252' }
export function decode(t: string, enc: string): string {
  if (!isBinary(t)) return t
  const e = ENC[enc.toLowerCase()] || 'utf-8'
  if (e === 'latin1') return t
  if (e === 'ascii') return t.replace(/[\x80-\xff]/g, '\ufffd')
  return new TextDecoder(e, { ignoreBOM: true }).decode(latin(t))
}
const TABLES: Record<string, Map<string, number>> = {}
export function encode(t: string, enc: string): string {
  const e = ENC[enc.toLowerCase()] || 'utf-8'
  if (e === 'utf-8') return fromBytes(utf8(t))
  if (e === 'utf-16le') { let s = ''; for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i); s += String.fromCharCode(c & 255, c >> 8) } return s }
  if (e === 'latin1') return [...t].map(c => c.codePointAt(0)! < 256 ? c : '?').join('')
  if (e === 'ascii') return [...t].map(c => c.codePointAt(0)! < 128 ? c : '?').join('')
  const m = TABLES[e] ||= new Map([...new TextDecoder(e).decode(Uint8Array.from({ length: 256 }, (_, i) => i))].map((c, i) => [c, i]))
  return [...t].map(c => { const b = m.get(c); return b === undefined ? '?' : String.fromCharCode(b) }).join('')
}
const rol = (x: number, n: number) => (x << n) | (x >>> (32 - n))
function padded(b: Uint8Array, little: boolean): DataView {
  const n = ((b.length + 8) >> 6) * 64 + 64, d = new DataView(new ArrayBuffer(n))
  new Uint8Array(d.buffer).set(b)
  d.setUint8(b.length, 128)
  d.setUint32(little ? n - 8 : n - 4, b.length * 8, little)
  d.setUint32(little ? n - 4 : n - 8, Math.floor(b.length / 536870912), little)
  return d
}
export function sha1(t: string): string {
  const d = padded(toBytes(t), false), h = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0], w = new Int32Array(80)
  for (let o = 0; o < d.byteLength; o += 64) {
    for (let i = 0; i < 80; i++) w[i] = i < 16 ? d.getInt32(o + 4 * i) : rol(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1)
    let [a, b, c, e, f] = h
    for (let i = 0; i < 80; i++) {
      const g = i < 20 ? ((b & c) | (~b & e)) + 0x5a827999 : i < 40 ? (b ^ c ^ e) + 0x6ed9eba1 : i < 60 ? ((b & c) | (b & e) | (c & e)) + 0x8f1bbcdc : (b ^ c ^ e) + 0xca62c1d6
      const x = (rol(a, 5) + g + f + w[i]) | 0
      f = e; e = c; c = rol(b, 30); b = a; a = x
    }
    ;[a, b, c, e, f].forEach((x, i) => { h[i] = (h[i] + x) | 0 })
  }
  return fromBytes(Uint8Array.from(h.flatMap(x => [x >>> 24, (x >>> 16) & 255, (x >>> 8) & 255, x & 255])))
}
export function md5(t: string): string {
  const d = padded(toBytes(t), true), S = [[7, 12, 17, 22], [5, 9, 14, 20], [4, 11, 16, 23], [6, 10, 15, 21]], h = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476]
  for (let o = 0; o < d.byteLength; o += 64) {
    let [a, b, c, e] = h
    for (let i = 0; i < 64; i++) {
      const r = i >> 4
      const f = r === 0 ? (b & c) | (~b & e) : r === 1 ? (e & b) | (~e & c) : r === 2 ? b ^ c ^ e : c ^ (b | ~e)
      const g = r === 0 ? i : r === 1 ? (5 * i + 1) & 15 : r === 2 ? (3 * i + 5) & 15 : (7 * i) & 15
      const x = (a + f + Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) + d.getInt32(o + 4 * g, true)) | 0
      a = e; e = c; c = b; b = (b + rol(x, S[r][i & 3])) | 0
    }
    ;[a, b, c, e].forEach((x, i) => { h[i] = (h[i] + x) | 0 })
  }
  return fromBytes(Uint8Array.from(h.flatMap(x => [x & 255, (x >>> 8) & 255, (x >>> 16) & 255, x >>> 24])))
}
