// Chunks: char, word, item, line, and reading and writing them. Rules: xtalk_py/xtalk/chunks.py (measured in LiveCode).
import { XtError, E } from './values.ts'

export type Spans = number[]                         // start, end, start, end, ...
const CACHE = new Map<string, Spans>()
const WS = (c: number) => c === 32 || c === 9 || c === 10 || c === 13

// a character is a code point: only texts with characters beyond 16 bits (emoji) need the slow way
let lastPlain = ''
export function wide(s: string): boolean {
  if (s === lastPlain) return false
  if (/[\ud800-\udbff]/.test(s)) return true
  if (s.length > 64) lastPlain = s
  return false
}
export function len(s: string): number { return wide(s) ? [...s].length : s.length }

function cut(text: string, kind: string, d: string): Spans {
  const out: Spans = []
  if (kind === 'word') {
    const n = text.length
    let i = 0
    while (i < n) {
      while (i < n && WS(text.charCodeAt(i))) i++
      if (i >= n) break
      let j = i
      while (j < n && !WS(text.charCodeAt(j))) j++
      out.push(i, j)
      i = j
    }
    return out
  }
  if (kind === 'char') {
    let p = 0
    for (const c of text) { out.push(p, p + c.length); p += c.length }
    return out
  }
  if (text === '') return out
  if (d === '') throw new XtError('chunk: empty delimiter')
  let i = 0
  for (;;) {
    const j = text.indexOf(d, i)
    if (j < 0) { out.push(i, text.length); break }
    out.push(i, j)
    i = j + d.length
  }
  if (out.length > 2 && out[out.length - 2] === text.length) out.length -= 2     // one trailing delimiter starts no new item
  return out
}
export const delim = (kind: string) => kind === 'item' ? E.itemDel : kind === 'line' ? E.lineDel : ''

export function spans(text: string, kind: string): Spans {
  const d = delim(kind)
  if (text.length < 40) return cut(text, kind, d)
  const key = kind + d + '\0' + text
  let r = CACHE.get(key)
  if (r === undefined) {
    if (CACHE.size > 256) CACHE.clear()
    CACHE.set(key, r = cut(text, kind, d))
  }
  return r
}
export function count(text: string, kind: string): number { return kind === 'char' ? len(text) : spans(text, kind).length / 2 }

// 1-based, negatives from the end -> [first, last] 0-based inclusive, or null
export function range(n: number, a: number, b: number): [number, number] | null {
  if (a < 0) a = n + 1 + a
  if (b < 0) b = n + 1 + b
  if (a < 1) a = 1
  if (b > n) b = n
  return a > b || n === 0 ? null : [a - 1, b - 1]
}

// The pieces of the texts read lately, one table for each kind and delimiter. The last two texts are at hand without a
// look-up (a matrix times a matrix reads two lists item by item); a full table becomes the old one, and what is still
// used comes over from there.
class Table {
  now = new Map<string, string[]>()
  old = new Map<string, string[]>()
  t1 = ''
  p1: string[] = []
  t2 = ''
  p2: string[] = []
  kind: string
  d: string
  constructor(kind: string, d: string) { this.kind = kind; this.d = d }
  parts(text: string): string[] {
    if (text === this.t1) return this.p1
    if (text === this.t2) return this.p2
    let p = this.now.get(text)
    if (p === undefined) {
      p = this.old.get(text)
      if (p === undefined) {
        const sp = cut(text, this.kind, this.d)
        p = []
        for (let i = 0; i < sp.length; i += 2) p.push(text.slice(sp[i], sp[i + 1]))
      }
      if (this.now.size > 2000) { this.old = this.now; this.now = new Map() }
      this.now.set(text, p)
    }
    this.t2 = this.t1; this.p2 = this.p1
    this.t1 = text; this.p1 = p
    return p
  }
}
const TABLES = new Map<string, Table>()
let itemT = new Table('item', ','), lineT = new Table('line', '\n')
const wordT = new Table('word', '')
function table(kind: string, d: string): Table {
  if (kind === 'word') return wordT
  const last = kind === 'item' ? itemT : lineT
  if (last.d === d) return last
  if (!TABLES.has(last.kind + last.d)) TABLES.set(last.kind + last.d, last)
  let t = TABLES.get(kind + d)
  if (t === undefined) TABLES.set(kind + d, t = new Table(kind, d))
  if (kind === 'item') itemT = t; else lineT = t
  return t
}
// chunk n of text (the usual case): the text's lines / items / words are kept for the next time
export function one(text: string, kind: string, n: number): string {
  if (n < 1) return get(text, kind, n, n)
  if (kind === 'char') return wide(text) ? [...text][n - 1] || '' : text.charAt(n - 1)
  const d = delim(kind)
  if (text.length < 12 && kind !== 'word' && d.length === 1) {      // "3,4,5": no table needed
    let i = 0, k = 1
    for (;;) {
      const j = text.indexOf(d, i)
      if (k === n) return j < 0 ? text.slice(i) : text.slice(i, j)
      if (j < 0) return ''
      i = j + 1
      k++
    }
  }
  if (d === '' && kind !== 'word') throw new XtError('chunk: empty delimiter')
  const p = table(kind, d).parts(text)
  return n <= p.length ? p[n - 1] : ''
}

export function get(text: string, kind: string, a: number, b: number): string {
  if (kind === 'char' && !wide(text)) {
    const r = range(text.length, a, b)
    return r ? text.slice(r[0], r[1] + 1) : ''
  }
  const sp = spans(text, kind), r = range(sp.length / 2, a, b)
  return r ? text.slice(sp[2 * r[0]], sp[2 * r[1] + 1]) : ''
}

export function put(text: string, kind: string, a: number, b: number, nw: string, mode: string): string {
  const plain = kind === 'char' && !wide(text), sp = plain ? [] : spans(text, kind), n = plain ? text.length : sp.length / 2
  const d = kind === 'word' ? ' ' : delim(kind)
  if (a > 0 && a > n) {                              // beyond the end: pad (a trailing delimiter counts as one)
    const k = n ? a - n - (d && text.endsWith(d) ? 1 : 0) : a - 1
    return text + d.repeat(Math.max(0, k)) + nw
  }
  const r = range(n, a, b)
  if (!r) throw new XtError("chunk: can't find that chunk")
  const s = plain ? r[0] : sp[2 * r[0]], e = plain ? r[1] + 1 : sp[2 * r[1] + 1]
  if (mode === 'into') return text.slice(0, s) + nw + text.slice(e)
  return mode === 'after' ? text.slice(0, e) + nw + text.slice(e) : text.slice(0, s) + nw + text.slice(s)
}

export function del(text: string, kind: string, a: number, b: number): string {
  const sp = spans(text, kind), n = sp.length / 2, r = range(n, a, b)
  if (kind === 'word' && r && r[0] > 0 && r[1] === n - 1) return text.slice(0, sp[2 * r[0] - 1])   // through the last word
  if (!r) return text
  let s = sp[2 * r[0]], e = sp[2 * r[1] + 1]
  if (kind === 'item' || kind === 'line') {          // take one delimiter with it
    const d = delim(kind)
    if (text.startsWith(d, e)) e += d.length
    else if (s >= d.length) s -= d.length
  } else if (kind === 'word') while (e < text.length && (text[e] === ' ' || text[e] === '\t')) e++
  return text.slice(0, s) + text.slice(e)
}
