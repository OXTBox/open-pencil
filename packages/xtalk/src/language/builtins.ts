// The built-in functions. Each takes the runtime, the frame and the values. Rules: xtalk_py/xtalk/interp.py.
import { XtError, E, T, N, tb, fold, xcmp, isArr, isNumericText, XtArray, textNum } from './values.ts'
import * as ch from './chunks.ts'
import * as by from './bytes.ts'
import { random1 } from './random.ts'

const bad = (m = 'expression: bad operand'): never => { throw new XtError(m) }
export function roundTo(x: number, places = 0): number {      // half away from zero
  if (x === Infinity || x === -Infinity) return x
  const f = 10 ** places, r = Math.floor(Math.abs(x) * f + 0.5)
  return r ? (x < 0 ? -r / f : r / f) : 0
}
// min / max / sum / average: several values, or one comma list (a trailing comma adds no item, an empty item is 0)
const list = (a: any[]): number[] => {
  if (a.length > 1) return a.map(N)
  const t = T(a[0]).split(',')
  if (t[t.length - 1] === '') t.pop()
  return t.map(N)
}
const char = (n: number) => { if (!(n >= 0 && n <= 0x10ffff)) bad(); return String.fromCodePoint(Math.trunc(n)) }
const code = (c: any) => { const t = T(c); return t ? t.codePointAt(0)! : 0 }

// an xTalk (PCRE) pattern as a JavaScript one
export function regExp(p: string, flags: string): RegExp {
  let q = p
  const m = /^\(\?([imsx]+)\)/.exec(q)
  if (m) { q = q.slice(m[0].length); for (const f of m[1]) if (f !== 'x' && !flags.includes(f)) flags += f }
  q = q.replace(/\\[^]|\(\?P</g, x => x === '\\z' || x === '\\Z' ? '$(?![^])' : x === '\\A' ? '(?<![^])' : x === '(?P<' ? '(?<' : x)
  return new RegExp(q, flags)
}
const RE = new Map<string, RegExp>()
export function search(pattern: any, text: any, what = 'matchText'): RegExpExecArray | null {
  const p = T(pattern)
  let r = RE.get(p)
  if (r === undefined) {
    try { r = regExp(p, '') } catch { throw new XtError(what + ': bad pattern') }
    if (RE.size > 500) RE.clear()
    RE.set(p, r)
  }
  return r.exec(T(text))
}

const FMT = /%([-+ 0#]*)(\d*)(?:\.(\d+))?([a-zA-Z%])/g
export function format(fmt: any, args: any[]): string {
  let i = 0
  return T(fmt).replace(FMT, (_m, flags: string, width: string, prec: string | undefined, conv: string) => {
    if (conv === '%') return '%'
    if (i >= args.length) bad('format: bad format')
    const a = args[i++]
    let s: string, sign = ''
    const num = () => { const n = typeof a === 'number' ? a : textNum(T(a)); return n === null ? bad('format: bad format') : n }
    const signed = (n: number) => { if (n < 0 || Object.is(n, -0)) { sign = '-'; return -n } sign = flags.includes('+') ? '+' : flags.includes(' ') ? ' ' : ''; return n }
    const p = prec === undefined ? 6 : Number(prec)
    const exp = (n: number, d: number) => n.toExponential(d).replace(/e([+-])(\d)$/, 'e$10$2')
    switch (conv) {
      case 'd': case 'i': case 'u': s = BigInt(signed(Math.trunc(num()))).toString(); if (prec !== undefined) s = s.padStart(p, '0'); break
      case 'x': s = BigInt(signed(Math.trunc(num()))).toString(16); if (flags.includes('#')) sign += '0x'; break
      case 'X': s = BigInt(signed(Math.trunc(num()))).toString(16).toUpperCase(); if (flags.includes('#')) sign += '0X'; break
      case 'o': s = BigInt(signed(Math.trunc(num()))).toString(8); break
      case 'f': case 'F': s = signed(num()).toFixed(p); break
      case 'e': case 'E': s = exp(signed(num()), p); if (conv === 'E') s = s.toUpperCase(); break
      case 'g': case 'G': {
        const n = signed(num()), q = p || 1, x = n === 0 ? 0 : Number(n.toExponential(q - 1).split('e')[1])
        s = x < -4 || x >= q ? exp(n, q - 1) : n.toFixed(Math.max(0, q - 1 - x))
        if (!flags.includes('#') && s.includes('.')) s = s.replace(/\.?0+(e|$)/, '$1')
        break
      }
      case 'c': s = isNumericText(a) ? char(N(a)) : T(a); break
      case 's': s = T(a); if (prec !== undefined) s = s.slice(0, p); break
      default: return bad('format: bad format')
    }
    const w = Number(width || 0), k = w - s.length - sign.length
    if (k <= 0) return sign + s
    if (flags.includes('-')) return sign + s + ' '.repeat(k)
    return flags.includes('0') && conv !== 's' && conv !== 'c' ? sign + '0'.repeat(k) + s : ' '.repeat(k) + sign + s
  })
}
export function urlEncode(x: any): string {
  let out = ''
  for (const c of T(x)) {
    if (/[A-Za-z0-9.\-_*]/.test(c)) out += c
    else if (c === ' ') out += '+'
    else for (const b of by.toBytes(c)) out += '%' + b.toString(16).toUpperCase().padStart(2, '0')
  }
  return out
}
// binaryDecode(fmt, data, var...) -> [how many, the values]. Built: h and H (hex digits, low / high half first)
export function binaryDecode(fmt: any, data: any): [number, string[]] {
  const b = by.toBytes(T(data)), out: string[] = []
  let pos = 0
  for (const [, letter, cnt] of T(fmt).matchAll(/([A-Za-z])(\*|\d*)/g)) {
    if (letter !== 'h' && letter !== 'H') bad(`binaryDecode: format ${letter} is not built yet (h and H are)`)
    const n = cnt === '*' ? (b.length - pos) * 2 : Number(cnt || 1), nb = (n + 1) >> 1
    if (n === 0 || pos + nb > b.length) break
    let hx = ''
    for (let i = pos; i < pos + nb; i++) { const h = b[i].toString(16).padStart(2, '0'); hx += letter === 'h' ? h[1] + h[0] : h }
    out.push(hx.slice(0, n))
    pos += nb
  }
  return [out.length, out]
}
function chunkOffset(kind: string) {
  return (rt: any, _fr: any, needle: any, hay: any, skip: any = 0) => {
    const text = T(hay), nd = fold(T(needle)), k = Math.max(0, Math.trunc(N(skip)))
    if (nd === '') return 0
    const sp = ch.spans(text, kind)
    if (T(rt.props.get('wholematches') ?? '').toLowerCase() === 'true') {
      for (let i = 2 * k; i < sp.length; i += 2) if (fold(text.slice(sp[i], sp[i + 1])) === nd) return i / 2 - k + 1
      return 0
    }
    if (2 * k >= sp.length) return 0
    const at = fold(text).indexOf(nd, sp[2 * k])    // the chunk the text begins in, counted after the skipped ones
    if (at < 0) return 0
    let n = 0
    for (let i = 2 * k; i < sp.length && sp[i] <= at; i += 2) n++
    return n
  }
}
const point = (p: any) => T(p).split(',').slice(0, 2).map(v => Math.round(N(v)))
const math = (f: (...a: number[]) => number) => (_rt: any, _fr: any, ...a: any[]) => f(...a.map(N))

export type Fn = (rt: any, fr: any, ...a: any[]) => any
export const BUILTINS: Record<string, Fn> = Object.assign(Object.create(null), {
  length: (_r, _f, x) => ch.len(T(x)),
  round: (_r, _f, x, p = 0) => roundTo(N(x), Math.trunc(N(p))),
  sqrt: (_r, _f, x) => N(x) < 0 ? bad() : Math.sqrt(N(x)),
  min: (_r, _f, ...a) => Math.min(...list(a)), max: (_r, _f, ...a) => Math.max(...list(a)),
  sum: (_r, _f, ...a) => list(a).reduce((x, y) => x + y, 0),
  average: (_r, _f, ...a) => { const l = list(a); return l.length ? l.reduce((x, y) => x + y, 0) / l.length : bad() },
  abs: math(Math.abs), trunc: math(Math.trunc), floor: math(Math.floor), ceil: math(Math.ceil), ceiling: math(Math.ceil),
  sin: math(Math.sin), cos: math(Math.cos), tan: math(Math.tan), atan: math(Math.atan), asin: math(Math.asin), acos: math(Math.acos),
  atan2: math(Math.atan2), exp: math(Math.exp), ln: math(Math.log), log10: math(Math.log10),
  toupper: (_r, _f, x) => T(x).toUpperCase(), tolower: (_r, _f, x) => T(x).toLowerCase(),
  offset: (_r, _f, needle, hay, skip = 0) => {
    const s = Math.max(0, Math.trunc(N(skip))), nd = fold(T(needle)), h = fold(T(hay))
    if (nd === '') return 0
    if (ch.wide(h)) { const c = [...h], i = c.slice(s).join('').indexOf(nd); return i < 0 ? 0 : [...c.slice(s).join('').slice(0, i)].length + 1 }
    const i = h.indexOf(nd, s)
    return i < 0 ? 0 : i + 1 - s
  },
  itemoffset: chunkOffset('item'), lineoffset: chunkOffset('line'), wordoffset: chunkOffset('word'),
  random: (_r, _f, n) => { const k = Math.trunc(N(n)); return k < 1 ? bad() : random1(k) },
  numtochar: (_r, _f, n) => char(N(n)), numtocodepoint: (_r, _f, n) => char(N(n)),
  chartonum: (_r, _f, c) => code(c), codepointtonum: (_r, _f, c) => code(c),
  numtobyte: (_r, _f, n) => String.fromCharCode(((Math.trunc(N(n)) % 256) + 256) % 256), bytetonum: (_r, _f, c) => code(c) % 256,
  keys: (_r, _f, a) => isArr(a) ? a.keys().join('\n') : '',
  'the number of elements': (_r, _f, a) => isArr(a) ? a.size : 0,
  param: (_r, f, n) => { const i = Math.trunc(N(n)); return i >= 1 && i <= f.args.length ? f.args[i - 1] ?? '' : '' },
  paramcount: (_r, f) => f.args.length,
  value: (r, f, text, obj) => obj !== undefined && T(obj) !== '' ? r.valueIn(T(text), T(obj)) : r.evalText(f, T(text)),
  isnumber: (_r, _f, x) => tb(isNumericText(x)),
  matchtext: (_r, _f, s, p) => tb(search(p, s) !== null),
  replacetext: (_r, _f, text, pattern, repl) => {
    try {
      const r = regExp(T(pattern), 'g'), to = T(repl)
      return T(text).replace(r, (...m) => to.replace(/\\(\d)/g, (_x, d) => typeof m[d] === 'string' ? m[d] : ''))
    } catch { return bad('replaceText: bad pattern') }
  },
  format: (_r, _f, fmt, ...a) => format(fmt, a),
  baseconvert: (_r, _f, num, from, to) => {
    const f = Math.trunc(N(from)), n = parseInt(T(num), f)
    const digits = '0123456789abcdefghijklmnopqrstuvwxyz'.slice(0, f), t = T(num).trim().toLowerCase().replace(/^[+-]/, '')
    if (n !== n || !t || [...t].some(c => !digits.includes(c))) bad()
    return n.toString(Math.trunc(N(to))).toUpperCase()
  },
  textdecode: (_r, _f, x, enc = 'native') => by.decode(T(x), T(enc)), textencode: (_r, _f, x, enc = 'native') => by.encode(T(x), T(enc)),
  sha1digest: (_r, _f, x) => by.sha1(T(x)), md5digest: (_r, _f, x) => by.md5(T(x)),
  binarydecode: (_r, _f, f, d) => binaryDecode(f, d)[0],
  base64encode: (_r, _f, x) => btoa(by.fromBytes(by.utf8(T(x)))),
  base64decode: (_r, _f, x) => { try { return new TextDecoder().decode(by.latin(atob(T(x).replace(/[^A-Za-z0-9+/=]/g, '')))) } catch { return bad() } },
  urlencode: (_r, _f, x) => urlEncode(x),
  urldecode: (_r, _f, x) => T(x).replace(/\+/g, ' ').replace(/%([0-9A-Fa-f]{2})/g, (_m, h) => String.fromCharCode(parseInt(h, 16))),
  $env: (r, _f, n) => r.env(T(n)),
  // the host's (windows, files, objects)
  globalloc: (r, _f, p) => { const [x, y] = point(p), w = r.host.windowPos(); return `${x + w[0]},${y + w[1]}` },
  localloc: (r, _f, p) => { const [x, y] = point(p), w = r.host.windowPos(); return `${x - w[0]},${y - w[1]}` },
  files: (r, _f, a) => r.host.list_dir('files', a === undefined ? null : T(a)), folders: (r, _f, a) => r.host.list_dir('folders', a === undefined ? null : T(a)),
  within: (r, _f, o, p) => r.host.within(T(o), T(p)), controlatloc: (r, _f, p) => r.host.control_at_loc(T(p)),
  measuretext: (r, _f, s, o, m = '') => r.host.measure_text(T(s), T(o), T(m)), shell: (r, _f, c) => r.host.shell(T(c)),
  specialfolderpath: (r, _f, x) => r.host.special_folder(T(x)), exists: (r, _f, x) => tb(r.host.exists(T(x))),
} as Record<string, Fn>)

// ---- split / combine
function pieces(text: string, d: string): string[] {
  if (d === '') return [...text]
  const p = text.split(d)
  if (p.length > 1 && p[p.length - 1] === '') p.pop()
  return p
}
export function splitValue(v: any, mode: string, d1: string | null, d2: string | null): any {
  const text = T(v)
  if (text === '') return ''                         // empty text stays empty
  const a = new XtArray()
  if (mode === 'set') { for (const x of pieces(text, d1 ?? '\n')) a.set(x, 'true'); return a }
  if (mode === 'column') {
    const rows = pieces(text, '\n').map(r => r.split('\t')), n = Math.max(...rows.map(r => r.length))
    for (let k = 0; k < n; k++) a.set(String(k + 1), rows.map(r => r[k] ?? '').join('\n'))
    return a
  }
  pieces(text, mode === 'row' ? '\n' : d1!).forEach((x, i) => {
    if (d2 === null) a.set(String(i + 1), x)
    else { const j = d2 === '' ? -1 : x.indexOf(d2); if (j < 0) a.set(x, ''); else a.set(x.slice(0, j), x.slice(j + d2.length)) }
  })
  return a
}
export function combineValue(v: any, mode: string, d1: string | null, d2: string | null): string {
  if (!isArr(v)) return ''
  const less = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0
  const keys = v.keys().sort((a, b) => less(a.toLowerCase(), b.toLowerCase()) || less(a, b)), el = (k: string) => T(v.get(k))
  return keys.map(k => d2 === null ? el(k) : k + d2 + el(k)).join(mode === 'delim' ? d1! : '\n')
}
// filter: * ? [..] match the whole line; a regex is found anywhere in it
export function filterText(text: string, kind: string, pattern: string, neg: boolean, regex: boolean): string {
  let r: RegExp
  const flags = E.cs ? 's' : 'is'
  if (regex) { try { r = regExp(pattern, flags) } catch { return bad('filter: bad pattern') } }
  else {
    let s = ''
    for (let i = 0; i < pattern.length; i++) {
      const c = pattern[i]
      if (c === '*') s += '.*'
      else if (c === '?') s += '.'
      else if (c === '[') {
        let j = i + 1
        if (pattern[j] === '!') j++
        if (pattern[j] === ']') j++
        while (j < pattern.length && pattern[j] !== ']') j++
        if (j >= pattern.length) s += '\\['
        else { let q = pattern.slice(i + 1, j).replace(/[\\\]\[]/g, '\\$&'); q = q[0] === '!' ? '^' + q.slice(1) : q[0] === '^' ? '\\' + q : q; s += `[${q}]`; i = j }
      } else s += c.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')
    }
    r = new RegExp(`^(?:${s})$`, flags)
  }
  return pieces2(text, kind).filter(x => r.test(x) !== neg).join(ch.delim(kind))
}
export function pieces2(text: string, kind: string): string[] {
  const sp = ch.spans(text, kind), out: string[] = []
  for (let i = 0; i < sp.length; i += 2) out.push(text.slice(sp[i], sp[i + 1]))
  return out
}
void xcmp
