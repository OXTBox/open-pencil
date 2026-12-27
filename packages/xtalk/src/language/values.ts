// Values: an xTalk value here is text (a JS string), a number (a JS number: text that still knows its full value) or an
// array (XtArray). A number becomes text only where text is needed, through the numberFormat, as in LiveCode.
// The rules are xtalk_py/xtalk/values.py's, measured in LiveCode 9.6.3.

export class XtError extends Error {
  constructor(msg: string) { super(msg); this.name = 'XtError' }
}
export class Thrown extends Error {                 // `throw x` in a script
  v: any
  constructor(v: any) { super(String(v)); this.v = v }
}

// What the running handler has set (each handler starts at the defaults and its caller's come back after it)
export const E = {
  itemDel: ',', lineDel: '\n', nf: '0.######', nfDec: 6, nfHash: true, cs: false,
  result: '' as any, depth: 0, refs: null as any, it: undefined as any,
}
export function setNumberFormat(f: string) {
  const i = f.indexOf('.')
  E.nf = f
  E.nfDec = i < 0 ? 0 : f.slice(i + 1).split('.')[0].length
  E.nfHash = f.includes('#')
}
export const fold = (s: string) => E.cs ? s : s.toLowerCase()

// An xTalk array. A key finds its element whatever its case (while the caseSensitive is false); keys keep their first
// spelling. Copying is lazy: a copy shares the table until one of the two is changed.
export class XtArray {
  m: Map<string, any>
  lk: Map<string, string> | null = null             // lower case -> the key as stored (made when first needed)
  shared = false
  constructor(m?: Map<string, any>) { this.m = m || new Map() }
  get size() { return this.m.size }

  copy(): XtArray {
    const n = new XtArray(this.m)
    n.lk = this.lk
    n.shared = this.shared = true
    return n
  }
  own() {
    const m = new Map<string, any>()
    for (const [k, v] of this.m) m.set(k, v instanceof XtArray ? v.copy() : v)
    this.m = m
    this.lk = null
    this.shared = false
  }
  real(k: string): string {
    if (E.cs || this.m.has(k)) return k
    let lk = this.lk
    if (lk === null) {
      lk = this.lk = new Map()
      for (const x of this.m.keys()) { const l = x.toLowerCase(); if (!lk.has(l)) lk.set(l, x) }
    }
    const r = lk.get(k.toLowerCase())
    return r === undefined ? k : r
  }
  get(k: string): any {
    const v = this.m.get(k)
    return v !== undefined || this.m.size === 0 ? v : this.m.get(this.real(k))
  }
  // an array held inside, ready to be changed (it may belong to a shared table)
  inner(k: string): any { if (this.shared) this.own(); return this.get(k) }
  has(k: string) { return this.m.has(k) || this.m.has(this.real(k)) }
  set(k: string, v: any) {
    if (this.shared) this.own()
    if (!this.m.has(k)) {
      const r = this.real(k)
      if (r === k && this.lk !== null) { const l = k.toLowerCase(); if (!this.lk.has(l)) this.lk.set(l, k) }
      k = r
    }
    this.m.set(k, v)
  }
  delete(k: string) {
    if (this.shared) this.own()
    this.m.delete(this.real(k))
    this.lk = null
  }
  keys(): string[] { return [...this.m.keys()] }
}
export const isArr = (v: any): v is XtArray => v instanceof XtArray

const NUM = /^\s*[+-]?(\d+\.?\d*([eE][+-]?\d+)?|\.\d+([eE][+-]?\d+)?|[iI][nN][fF]([iI][nN][iI][tT][yY])?|[nN][aA][nN])\s*$/

export function parseNum(s: string): number {       // text that NUM matches -> its number
  const n = Number(s)
  if (n === n) return n
  const t = s.trim().toLowerCase()
  return t.includes('inf') ? (t[0] === '-' ? -Infinity : Infinity) : NaN
}

const NUMC = new Map<string, number | null>()       // the same texts are read as numbers again and again
// the number a text stands for, or null
export function textNum(s: string): number | null {
  if (s === '') return null
  const c = s.charCodeAt(0)
  if (c > 57 && c < 128 && c !== 105 && c !== 73 && c !== 110 && c !== 78) return null     // starts with a letter: no number
  let r = NUMC.get(s)
  if (r === undefined) {
    r = NUM.test(s) ? parseNum(s) : null
    if (NUMC.size > 20000) NUMC.clear()
    NUMC.set(s, r)
  }
  return r
}
export const isNumericText = (v: any) => typeof v === 'number' || (typeof v === 'string' && textNum(v) !== null)

// number -> text the way LiveCode shows it: whole numbers plain, others with numberFormat's decimals
export function fmtNum(n: number): string {
  if (Number.isInteger(n)) return Math.abs(n) < 1e21 ? (n === 0 ? '0' : String(n)) : BigInt(n).toString()
  if (n !== n) return 'nan'
  if (n === Infinity || n === -Infinity) return n > 0 ? 'inf' : '-inf'
  const d = E.nfDec
  let s = n.toFixed(d)
  if (d < 10 && Number.isInteger(n * 2 ** (d + 1)) && n.toFixed(d + 1).endsWith('5')) {      // exactly half way: to the even digit
    const down = n.toFixed(d + 1).slice(0, d ? -1 : -2)
    if ('02468'.includes(down[down.length - 1])) s = down
  }
  if (E.nfHash && s.includes('.')) {
    let i = s.length
    while (s.charCodeAt(i - 1) === 48) i--
    if (s.charCodeAt(i - 1) === 46) i--
    s = s.slice(0, i)
  }
  return s === '-0' || s === '' ? '0' : s
}

// a value as text
export function T(v: any): string {
  if (typeof v === 'string') return v
  if (typeof v === 'number') return (v | 0) === v && v !== 0 ? '' + v : fmtNum(v)
  if (v === undefined || v === null || v instanceof XtArray) return ''
  if (typeof v === 'boolean') return v ? 'true' : 'false'
  return String(v)
}
const bad = (): never => { throw new XtError('expression: bad operand') }
function Nslow(v: any): number {
  if (v === undefined) return 0
  if (typeof v !== 'string') v = T(v)
  const r = textNum(v)
  return r !== null ? r : v.trim() === '' ? 0 : bad()
}
// a value as a number: empty is 0, other text that is no number is an error
export const N = (v: any): number => typeof v === 'number' ? v : Nslow(v)

// only "true" (any case, no spaces) is true
export function toBool(v: any): boolean {
  if (v === 'true') return true
  if (v === 'false' || v === '' || typeof v !== 'string') return false
  return v.length === 4 && v.toLowerCase() === 'true'
}
export const tb = (b: boolean) => b ? 'true' : 'false'

// -1/0/1 for two numbers, equal within LiveCode's tolerance (about 10 steps of a double)
export function numCmp(x: number, y: number): number {
  if (x === y) return 0
  const d = x - y
  if (d === Infinity) return 1
  if (d === -Infinity) return -1
  const a = d < 0 ? -d : d
  if (a <= 2.220446049250313e-16 || a <= 2.220446049250313e-15 * Math.max(Math.abs(x), Math.abs(y))) return 0
  return d > 0 ? 1 : -1
}
export const feq = (x: number, y: number) => x === y || numCmp(x, y) === 0
export const flt = (x: number, y: number) => x < y && numCmp(x, y) < 0
export const fgt = (x: number, y: number) => x > y && numCmp(x, y) > 0

const asNum = (v: any): number | null => typeof v === 'number' ? v : typeof v === 'string' ? textNum(v) : null

// -1/0/1 of two values the LiveCode way: as numbers when both are, else text ignoring case
export function xcmp(a: any, b: any): number {
  if (typeof a === 'number' && typeof b === 'number') return numCmp(a, b)
  if (isArr(a) || isArr(b)) return arrayCmp(a, b)
  const x = asNum(a)
  if (x !== null) {
    const y = asNum(b)
    if (y !== null) return numCmp(x, y)
  }
  const s = fold(T(a)), t = fold(T(b))
  return s === t ? 0 : codeLess(s, t) ? -1 : 1
}
function codeLess(a: string, b: string): boolean { return a < b }

export function arrayCmp(a: any, b: any): number {
  if (isArr(a) && isArr(b)) return sameArray(a, b) ? 0 : 1
  const arr: XtArray = isArr(a) ? a : b
  if (arr.size === 0) return isArr(a) ? xcmp('', T(b)) : xcmp(T(a), '')
  return 1
}
function sameArray(a: XtArray, b: XtArray): boolean {
  if (a.m === b.m) return true
  if (a.size !== b.size) return false
  for (const [k, v] of a.m) {
    const w = b.m.get(k)
    if (w === undefined) return false
    if (isArr(v) || isArr(w)) { if (!isArr(v) || !isArr(w) || !sameArray(v, w)) return false }
    else if (T(v) !== T(w)) return false
  }
  return true
}
export const isEmpty = (v: any) => v === '' || (typeof v !== 'string' && typeof v !== 'number' && (isArr(v) ? v.size === 0 : T(v) === ''))

// a value put into a variable: an array is copied
export const CP = (v: any) => v instanceof XtArray ? v.copy() : v
