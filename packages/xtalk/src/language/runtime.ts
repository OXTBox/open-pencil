// What translated scripts run on: the helpers their code names, and Ctx, the script context of one object (its handlers,
// its script locals). Handlers are translated the first time they are called.
import { XtError, Thrown, E, setNumberFormat, XtArray, isArr, T, N, tb, toBool, CP, fold, feq, flt, fgt, numCmp, xcmp, isEmpty, isNumericText, textNum } from './values.ts'
import * as ch from './chunks.ts'
import { parseScript, parseExpr, parseStatements } from './parser.ts'
import { genHandler, genText, ScriptInfo, NUMFNS, ENGINE_PROPS, objName, type Shadow } from './gen.ts'
import { BUILTINS, roundTo, search, binaryDecode, splitValue, combineValue, filterText, pieces2 } from './builtins.ts'
import { dateTime, convertDate } from './dates.ts'
import { random1, seed } from './random.ts'
import { parseColour } from './colors.ts'
import { Host } from './host.ts'

export const PASS = { pass: true }                   // what a handler that ran `pass` answers
export type Cell = { v: any }
export class Vars {                                  // script locals, or the globals: each name one cell
  m = new Map<string, Cell>()
  cell(n: string): Cell { let c = this.m.get(n); if (c === undefined) this.m.set(n, c = { v: undefined }); return c }
  get(n: string): any { const c = this.m.get(n); return c === undefined ? undefined : c.v }
}
export class Frame {
  args: any[]
  refs: any = null
  vars: Map<string, any> = null as any
  globals: Set<string> = null as any
  below: Set<string> | null = null
  constructor(args: any[]) { this.args = args }
}
export interface Handler {
  key: string; kind: string; name: string; params: string[]; body: any[]; byref: number[]; ctx: Ctx
  fn: ((fr: Frame) => any) | null; epoch: number
}

// extensions' functions (xt3d_...): lower-case name -> function(...values). After the scripts' handlers, before the built-ins
export const EXTERNALS = new Map<string, (...a: any[]) => any>()
export const CLOCK: { now: () => number } = { now: () => Date.now() }        // milliseconds

// What the loaded scripts define that the translator must know: functions with @ parameters, and own versions of
// built-in names. When that grows, handlers are translated again at their next call.
const SHADOW: Shadow = { byref: new Set(), numfns: false, own: new Set() }
const OWN = new Set(['do', 'split', 'combine', 'filter', 'select'])
let EPOCH = 1

// ------------------------------------------------------------------ helpers of the translated code
const divZero = (c = 'expression'): never => { throw new XtError(c + ': divide by zero') }
const bad = (m = 'expression: bad operand'): never => { throw new XtError(m) }
const noChunk = (kind: string, text: string, p: any): number => {
  if (typeof p === 'number') return Math.floor(p)
  const n = ch.count(text, kind)
  return p === 'any' ? random1(Math.max(n, 1)) : n ? (n + 1) >> 1 : 1
}
const u32 = (v: any) => { const n = roundTo(N(v)); return n < 0 ? 0 : n % 4294967296 }
const AMONG = new Map<string, { nums: number[]; texts: Set<string>; items: Set<string> }>()

export const X = {
  E, T, N, tb, CP, toBool, fold, feq, flt, fgt, xcmp, isEmpty, XtError, Thrown, PASS, objName, splitValue, combineValue, filterText,
  arg: (v: any) => v === undefined ? '' : v instanceof XtArray ? v.copy() : v,
  fle: (a: number, b: number) => a <= b || numCmp(a, b) <= 0,
  fge: (a: number, b: number) => a >= b || numCmp(a, b) >= 0,
  xeq(a: any, b: any): boolean {
    if (typeof a === 'number' && typeof b === 'number') return feq(a, b)
    if (a === b && typeof a === 'string') { const n = textNum(a); return n === null || n === n }
    return xcmp(a, b) === 0
  },
  fdiv: (a: number, b: number) => b === 0 ? divZero() : a / b,
  adiv: (a: number, b: number) => b === 0 ? divZero('divide') : a / b,
  idiv: (a: number, b: number) => b === 0 ? divZero() : Math.trunc(a / b),
  fmod: (a: number, b: number) => b === 0 ? divZero() : a % b,
  fpow(a: number, b: number) {
    const r = a ** b
    return Number.isFinite(r) || !Number.isFinite(a) || !Number.isFinite(b) ? r : bad()
  },
  fsqrt: (a: number) => a < 0 ? bad() : Math.sqrt(a),
  fround: (x: number) => { const r = Math.floor(Math.abs(x) + 0.5); return x < 0 ? -r : r },
  bitand: (a: any, b: any) => (u32(a) & u32(b)) >>> 0, bitor: (a: any, b: any) => (u32(a) | u32(b)) >>> 0,
  bitxor: (a: any, b: any) => (u32(a) ^ u32(b)) >>> 0, bitnot: (a: any) => ~u32(a) >>> 0,
  xhas: (l: string, r: string) => fold(l).includes(fold(r)), xin: (l: string, r: string) => fold(r).includes(fold(l)),
  xbegins: (l: string, r: string) => fold(l).startsWith(fold(r)), xends: (l: string, r: string) => fold(l).endsWith(fold(r)),
  xwithin(l: string, r: string): boolean {
    const p = l.split(',').map(textNum), q = r.split(',').slice(0, 4).map(textNum)
    if (p.length < 2 || q.length < 4 || p[0] === null || p[1] === null || q.includes(null)) bad()
    const [x1, y1, x2, y2] = q as number[]
    return x1 <= p[0]! && p[0]! < x2 && y1 <= p[1]! && p[1]! < y2
  },
  among(l: any, r: string, kind: string): boolean {
    const key = kind + ch.delim(kind) + '\0' + r
    let e = AMONG.get(key)
    if (e === undefined) {
      if (AMONG.size > 256) AMONG.clear()
      e = { nums: [], texts: new Set(), items: new Set() }
      for (const i of pieces2(r, kind)) { const n = textNum(i); if (n !== null) e.nums.push(n); else { e.items.add(i); e.texts.add(i.toLowerCase()) } }
      AMONG.set(key, e)
    }
    const x = typeof l === 'number' ? l : textNum(T(l))
    if (x !== null) return e.nums.some(y => numCmp(x, y) === 0)
    return E.cs ? e.items.has(T(l)) : e.texts.has(T(l).toLowerCase())
  },
  isa(v: any, t: string): boolean {
    if (t === 'array') return isArr(v)
    if (isArr(v)) return false
    if (t === 'number') return isNumericText(v)
    const s = T(v)
    switch (t) {
      case 'integer': { const n = textNum(s); return n !== null && (Math.abs(n) === Infinity || (Number.isInteger(n) && !/[e.]/i.test(s))) }
      case 'boolean': return s === 'true' || s === 'false'
      case 'color': case 'colour': { const c = s.split(',').length; return (c === 1 || c === 3) && parseColour(s) !== null }
    }
    return false
  },
  count: ch.count,
  chunk1: (kind: string, text: string, n: number) => ch.one(text, kind, Math.floor(n)),
  chunkOf(kind: string, text: string, a: any, b: any): string {
    const x = noChunk(kind, text, a)
    return ch.get(text, kind, x, b === null ? x : noChunk(kind, text, b))
  },
  putChunk(kind: string, cur: string, a: any, b: any, v: string, mode: string): string {
    const x = noChunk(kind, cur, a)
    return ch.put(cur, kind, x, b === null ? x : noChunk(kind, cur, b), v, mode)
  },
  cutChunk(kind: string, cur: string, a: any, b: any): string {
    const x = noChunk(kind, cur, a)
    return ch.del(cur, kind, x, b === null ? x : noChunk(kind, cur, b))
  },
  KYS: (ks: string[]) => ks.includes(',') ? [ks.join('')] : ks,            // a[x,y]: one key "x,y"
  aget1(arr: any, k: string): any { if (!(arr instanceof XtArray)) return ''; const v = arr.get(k); return v === undefined ? '' : v },
  aget(arr: any, ks: string[]): any {
    for (const k of ks) { if (!(arr instanceof XtArray)) return ''; arr = arr.get(k); if (arr === undefined) return '' }
    return arr
  },
  aput1(arr: any, k: string, v: any): XtArray {
    if (!(arr instanceof XtArray)) arr = new XtArray()
    arr.set(k, v instanceof XtArray ? v.copy() : v)
    return arr
  },
  aput(arr: any, ks: string[], v: any, mode: string): XtArray {
    if (!(arr instanceof XtArray)) arr = new XtArray()
    if (v instanceof XtArray) v = v.copy()
    let cur: XtArray = arr
    for (let i = 0; i < ks.length - 1; i++) {
      let n = cur.inner(ks[i])
      if (!(n instanceof XtArray)) cur.set(ks[i], n = new XtArray())
      cur = n
    }
    const k = ks[ks.length - 1]
    cur.set(k, mode === 'into' ? v : mode === 'after' ? T(cur.get(k)) + T(v) : T(v) + T(cur.get(k)))
    return arr
  },
  adel(arr: any, ks: string[]) {
    for (let i = 0; i < ks.length - 1 && arr instanceof XtArray; i++) arr = arr.inner(ks[i])
    if (arr instanceof XtArray) arr.delete(ks[ks.length - 1])
  },
  elements: (a: any): any[] => isArr(a) ? [...a.m.values()].map(CP) : bad("repeat: can't treat text as an array"),
  keysOf: (a: any): string[] => isArr(a) ? a.keys() : T(a) === '' ? [] : [...T(a)],
  pieces: pieces2,
  pname(name: string, v: any): string { if (v === undefined || isArr(v)) return name; const t = T(v); return t !== '' ? t : name },
  cantPut(_v: any): never { throw new XtError("put: can't put into that") },
  // an error a script's `catch` takes: its text. Anything else is a fault of ours and goes on
  caught(e: any): string {
    if (e instanceof Thrown) return e.v
    if (e instanceof XtError) return e.message
    if (e instanceof RangeError && /call stack/i.test(e.message)) return 'handler: stack overflow'
    throw e
  },
}
const NAMES = Object.keys(X), VALUES = Object.values(X)
const make = (rt: Ctx, code: string) => build('"use strict";\n' + code)(rt, ...VALUES)
// Text into a program. A web page may forbid the usual way (a policy without 'unsafe-eval'); a script of the page's own then does the same.
let build = (code: string): Function => {
  try { return new Function('rt', ...NAMES, code) } catch (e) {
    if (!(e instanceof EvalError) || typeof document === 'undefined') throw e
    build = byScript
    return byScript(code)
  }
}
function byScript(code: string): Function {
  const g = globalThis as any, o = document.createElement('script')
  o.textContent = `globalThis.xtMade = function (rt, ${NAMES.join(', ')}) {${code}\n}`
  g.xtMade = null
  document.head.append(o)                            // runs at once
  o.remove()
  if (!g.xtMade) throw new SyntaxError('the script did not become a program')
  return g.xtMade
}

const ALIAS: Record<string, string> = { itemdel: 'itemdelimiter', linedel: 'linedelimiter', itemdelim: 'itemdelimiter' }
const MAY_BE_EMPTY = new Set(`keysdown pendingmessages frontscripts backscripts focusedobject selection selectedtext selectedfield selectedline
  selectedchunk target mousecontrol clicktext clickline clickchunk clickfield foundtext stacksinuse loadedextensions clipboard files
  folders mousestack scriptparsingerrors`.split(/\s+/).concat('detailed files', 'detailed folders'))

export class Ctx {
  handlers = new Map<string, Handler>()
  S = new Vars()
  G: Vars
  host: any
  props: Map<string, any>
  info = new ScriptInfo({}, [])
  loadErrors: string[] = []
  output: string[] = []
  texts = new Map<string, any>()                     // code made at run time -> its function

  constructor(script = '', shared?: { G: Vars; host: any; props: Map<string, any> }) {
    this.G = shared ? shared.G : new Vars()
    this.host = shared ? shared.host : new Host()
    this.props = shared ? shared.props : new Map()
    if (script.trim()) this.load(script)
  }

  load(script: string) {
    const h = parseScript(script), top = h['#top'] || []
    this.loadErrors = h['#errors'] || []
    const sg = h['#sglobals'] || {}, sb = h['#sbelow'] || {}
    for (const k of ['#top', '#errors', '#sglobals', '#sbelow']) delete h[k]
    const info = new ScriptInfo(h, top, { ...this.info.sglobals, ...sg }, { ...this.info.sbelow, ...sb })
    for (const n of this.info.snames) info.snames.add(n)
    this.info = info
    let grew = this.handlers.size > 0
    for (const key in h) {
      const [kind, name, params, body, byref] = h[key]
      this.handlers.set(key, { key, kind, name, params, body, byref, ctx: this, fn: null, epoch: 0 })
      if (kind === 'function' && byref.length && !SHADOW.byref.has(key)) { SHADOW.byref.add(key); grew = true }
      if (Object.hasOwn(NUMFNS, key) && !SHADOW.numfns) { SHADOW.numfns = true; grew = true }
      if (OWN.has(key) && !SHADOW.own.has(key)) { SHADOW.own.add(key); grew = true }
    }
    if (grew) EPOCH++
    this.texts.clear()
    const fr = new Frame([])
    this.openFrame(fr, [], [], null, null)
    for (const st of top) {                          // script-level local / global / constant lines
      if (st[0] === 'global') for (const n of st[1]) { const c = this.G.cell(n.toLowerCase()); if (c.v === undefined) c.v = '' }
      else if (st[0] === 'constant') this.S.cell(st[1].toLowerCase()).v = this.run1(st[2], fr)
      else st[1].forEach((n: string, i: number) => { this.S.cell(n.toLowerCase()).v = st[2][i] === null ? '' : this.run1(st[2][i], fr) })
    }
  }
  run1(tree: any, fr: Frame): any {
    if (tree[0] === 'str' || tree[0] === 'num') return tree[1]
    const v = make(this, genText(this.info, SHADOW, tree, true))(fr)
    return isArr(v) ? '' : v
  }

  pass() {}                                          // called on every pass of a repeat

  // ------------------------------------------------------------ handlers
  lookup(n: string): Handler | null { return this.handlers.get(n) || null }          // n in lower case; the stack layer walks the message path
  afterPass(_h: Handler, _args: any[]): any { return '' }
  hasHandler(n: string): boolean { return this.lookup(n) !== null }

  compile(h: Handler): (fr: Frame) => any {
    const { code } = genHandler(this.info, SHADOW, h.name, h.params, h.body, h.byref)
    h.epoch = EPOCH
    return h.fn = make(this, code)
  }
  source(name: string): string { const h = this.handlers.get(name.toLowerCase())!; return genHandler(this.info, SHADOW, h.name, h.params, h.body, h.byref).code }

  invoke(h: Handler, args: any[]): any {
    const fn = h.epoch === EPOCH ? h.fn! : h.ctx.compile(h)
    if (E.depth >= 400) throw new XtError('handler: stack overflow')
    E.depth++
    // itemDel, lineDel, numberFormat and caseSensitive belong to the handler: each starts at the defaults
    const i = E.itemDel, l = E.lineDel, nf = E.nf, cs = E.cs, fr = new Frame(args)
    E.itemDel = ','
    E.lineDel = '\n'
    E.cs = false
    if (nf !== '0.######') setNumberFormat('0.######')
    let r: any
    try { r = fn(fr) } finally {
      E.depth--
      E.itemDel = i
      E.lineDel = l
      E.cs = cs
      if (E.nf !== nf) setNumberFormat(nf)
      E.refs = fr.refs
    }
    if (r === PASS) { r = h.ctx.afterPass(h, args); E.refs = fr.refs }
    return r
  }
  call(name: string, ...args: any[]): string { return T(this.callRaw(name, args)) }
  callRaw(name: string, args: any[]): any {
    const h = this.lookup(name.toLowerCase())
    if (h === null) throw new XtError(`handler: can't find handler ${name}`)
    return this.invoke(h, args)
  }

  // a function call: the scripts' own handlers, then extensions, then the built-in functions
  fn(fr: Frame, name: string, n: string, args: any[], back: any[] | null): any {
    const h = this.lookup(n)
    if (h !== null && h.kind === 'function') {
      const r = this.invoke(h, args)
      if (back !== null && E.refs !== null) { const refs = E.refs; for (const i in refs) { const b = back[i as any]; if (b && (b[0] === 'var' || b[0] === 'idx')) b[1](refs[i]) } }
      return r
    }
    const x = EXTERNALS.get(n)
    if (x !== undefined) return x(...args)
    const f = BUILTINS[n]
    if (f === undefined) {
      if (n === 'mouse' && args.length && this.host.mouse_button) return this.host.mouse_button(args[0])
      if (!args.length || n === 'mouse') return this.fnAsProp(name, fr)
      throw new XtError(`expression: can't find function ${name}`)
    }
    if (back !== null) {
      let vals: any[] = [], r: any
      if (n === 'binarydecode') [r, vals] = binaryDecode(args[0], args[1])
      else if (n === 'matchtext') { const m = search(args[1], args[0]); r = tb(m !== null); if (m) vals = m.slice(1).map(g => g ?? '') }
      else return f(this, fr, ...args)
      vals.forEach((v, i) => { if (i + 2 < back.length) { if (!back[i + 2]) X.cantPut(v); back[i + 2][1](v) } })
      return r
    }
    return f(this, fr, ...args)
  }
  fnAsProp(name: string, fr: Frame): any {           // mouseLoc() is the mouseLoc
    try { return this.prop(name.toLowerCase(), fr) } catch (e) {
      if (!(e instanceof XtError) || !e.message.includes('unknown property')) throw e
    }
    throw new XtError(`expression: can't find function ${name}`)
  }
  // a command line: a handler of the scripts, else an extension's, else the host's (go, show, send...). layout: the line's
  // words, null for each value (or null: values only). Answers what the handler's @ parameters hold at its end, or null
  cmd(_fr: Frame, name: string, vals: any[], layout: any[] | null, kinds: string[] | null): any {
    const h = this.lookup(name)
    if (h !== null) {
      if (h.byref.length && kinds !== null) for (const i of h.byref) {
        if (kinds[i] === 'chunk') throw new XtError(`handler: parameter ${i + 1} of ${name} is not a variable`)
        if (kinds[i] === 'idx') vals[i] = CP(vals[i])
      }
      E.result = this.invoke(h, vals)
      return E.refs
    }
    if (name === 'convert' && vals.length) {
      let i = 0
      const ws = (layout || vals.map(() => null)).map(w => w === null ? T(vals[i++]) : w), to = ws.indexOf('to', 1)
      const [v, err] = convertDate(ws[0], to < 0 ? '' : ws.slice(to + 1).join(' '), new Date(CLOCK.now()))
      E.result = err
      return v === null ? null : { 0: v }
    }
    const x = EXTERNALS.get(name)
    if (x !== undefined) { E.result = T(x(...vals)); return null }
    let i = 0
    const raw = name === 'dispatch'
    this.host.keep = false
    const was = E.result, parts = (layout || vals.map(() => null)).map(w => w === null ? ['e', raw ? vals[i++] : T(vals[i++])] : ['w', w])
    const r = this.host.command(name, parts, this) ?? ''
    E.result = this.host.keep ? was : r
    return null
  }

  // ------------------------------------------------------------ code by name: `do`, value(), handlers in frame mode
  openFrame(fr: Frame, params: string[], byref: number[], globals: string[] | null, below: string[] | null) {
    fr.vars = new Map()
    params.forEach((p, i) => fr.vars.set(p, byref.includes(i) ? fr.args[i] ?? '' : X.arg(fr.args[i])))
    fr.globals = new Set(globals)
    if (globals) for (const g of globals) { const c = this.G.cell(g); if (c.v === undefined) c.v = '' }
    fr.below = below && new Set(below)
  }
  sync(fr: Frame, vals: any[], globals: string[]) {
    const m: Map<string, any> = fr.vars || (fr.vars = new Map())
    if (!fr.globals) fr.globals = new Set(globals)
    for (let i = 0; i < vals.length; i += 2) if (vals[i + 1] === undefined) m.delete(vals[i]); else m.set(vals[i], vals[i + 1])
  }
  private place(fr: Frame, n: string): Cell | null { // the script local or global a name stands for; null: the handler's own variable
    if (fr.globals.has(n)) return this.G.cell(n)
    if (fr.vars.has(n) || (fr.below !== null && fr.below.has(n))) return null
    const c = this.S.m.get(n)
    return c !== undefined && c.v !== undefined ? c : null
  }
  curvar(fr: Frame, n: string): any { const c = this.place(fr, n); return c === null ? fr.vars.get(n) : c.v }        // undefined: never set
  getvar(fr: Frame, name: string): any {
    const n = name.toLowerCase(), v = this.curvar(fr, n)
    return v === undefined ? fr.globals.has(n) ? '' : name : v
  }
  getArr(fr: Frame, n: string): any { const v = this.curvar(fr, n); return isArr(v) ? v : '' }
  setvar(fr: Frame, n: string, v: any) { const c = this.place(fr, n); if (c === null) fr.vars.set(n, v); else c.v = v }
  deleteVar(fr: Frame, n: string) { if (fr.vars.has(n)) fr.vars.delete(n); else { const c = this.place(fr, n); if (c) c.v = '' } }
  declareGlobal(fr: Frame, n: string) { fr.globals.add(n); const c = this.G.cell(n); if (c.v === undefined) c.v = '' }
  propName(fr: Frame, name: string): string { return X.pname(name, this.curvar(fr, name.toLowerCase())) }

  text(code: string, isExpr: boolean): (fr: Frame) => any {
    const key = (isExpr ? 'e' : 's') + EPOCH + ':' + code
    let f = this.texts.get(key)
    if (f === undefined) {
      f = make(this, genText(this.info, SHADOW, isExpr ? parseExpr(code) : parseStatements(code), isExpr))
      if (this.texts.size > 2000) this.texts.clear()
      this.texts.set(key, f)
    }
    return f
  }
  doText(fr: Frame, code: string): any { return this.text(code, false)(fr) }
  evalText(fr: Frame, code: string): any { return this.text(code, true)(fr) }
  valueIn(code: string, _obj: string): any { return this.eval(code) }
  frame(args: any[] = []): Frame { const fr = new Frame(args); this.openFrame(fr, [], [], null, null); return fr }
  eval(code: string, fr = this.frame()): any { return this.evalText(fr, code) }
  run(code: string, fr = this.frame()): any { const r = this.doText(fr, code); return r === undefined || r === PASS ? '' : r }

  // ------------------------------------------------------------ properties
  prop(name: string, fr: Frame): any {
    const n = Object.hasOwn(ALIAS, name) ? ALIAS[name] : name
    switch (n) {
      case 'result': return E.result
      case 'itemdelimiter': return E.itemDel
      case 'linedelimiter': return E.lineDel
      case 'numberformat': return E.nf
      case 'casesensitive': return tb(E.cs)
      case 'milliseconds': case 'millisecs': return Math.floor(CLOCK.now())
      case 'seconds': return Math.floor(CLOCK.now() / 1000)
      case 'long seconds': return Math.round(CLOCK.now()) / 1000
      case 'ticks': return Math.floor(CLOCK.now() * 0.06)
      case 'paramcount': return fr.args.length
    }
    const p = this.props.get(n)
    if (p !== undefined) return p
    if (n === 'platform') return this.host.platform
    if (n.endsWith('date') || n.endsWith('time')) { const d = dateTime(n, new Date(CLOCK.now())); if (d !== null) return d }
    const h = this.host.get_prop('', n, null, this)
    if (h !== '' || MAY_BE_EMPTY.has(n)) return h
    throw new XtError(`expression: unknown property "the ${n}"`)
  }
  propKey(name: string, key: string): any { return this.host.get_global_key ? this.host.get_global_key(name, key) : '' }
  setPropKey(name: string, key: string, v: any) { if (this.host.set_global_key) this.host.set_global_key(name, key, v); else this.setGlobalProp(name, v) }
  setGlobalProp(name: string, v: string) {
    if (Object.hasOwn(ALIAS, name)) name = ALIAS[name]
    E.result = ''                                    // every `set` empties the result
    switch (name) {
      case 'itemdelimiter': E.itemDel = v; return
      case 'linedelimiter': E.lineDel = v; return
      case 'numberformat': setNumberFormat(v); return
      case 'casesensitive': E.cs = v.toLowerCase() === 'true'; return
      case 'randomseed': { const s = Math.floor(N(v) + 0.5); this.props.set(name, s); seed(s); return }
    }
    this.props.set(name, v)
    const r = this.host.on_global_prop?.(name, v)
    if (typeof r === 'string' && r) E.result = r
  }
  // the <name> of <a value>: a built-in function of that name, else a property of the object the value names
  propOf(fr: Frame, _name: string, prop: string, v: any, key: string | null): any {
    const f = BUILTINS[prop]
    if (f !== undefined) return f(this, fr, v)
    return this.host.get_prop(T(v), prop, key, this)
  }

  // ------------------------------------------------------------ objects
  meVal(fr: Frame): any { return fr.vars ? this.getvar(fr, 'me') : this.S.get('me') ?? 'me' }
  meDesc(fr: Frame): string { return T(this.meVal(fr)) }
  mePut(fr: Frame, v: any, mode: string) { if (!fr.vars) this.openFrame(fr, [], [], null, null); this.setvar(fr, 'me', mode === 'into' ? v : mode === 'after' ? T(this.curvar(fr, 'me')) + T(v) : T(v) + T(this.curvar(fr, 'me'))) }
  thisObj(typ: string): string { return this.host.current(typ) }
  objValue(typ: string, desc: string): any {         // a field or button used as a value is its text; any other object stands for itself
    return typ === 'field' || typ === 'fld' || typ === 'button' || typ === 'btn' ? this.host.get_prop(desc, 'text', null, this) : desc
  }
  putObj(desc: string, v: any, mode: string) {
    const t = T(v), h = this.host
    if (mode !== 'into' && h.put_text) return h.put_text(desc, t, mode)
    const cur = mode === 'after' || mode === 'before' ? T(h.get_prop(desc, 'text', null, this)) : ''
    h.set_prop(desc, 'text', mode === 'before' ? t + cur : cur + t, null)
  }
  putUrl(kind: string, ref: string, v: any, mode: string) {
    let t = T(v)
    if (mode !== 'into') { const cur = T(this.host.read_url(kind, ref)); t = mode === 'after' ? cur + t : t + cur }
    const r = this.host.write_url(kind, ref, t)
    E.result = typeof r === 'string' ? r : ''
  }
  // a chunk of an object's text: [the object, start, end]
  fcObj(desc: string): any[] { return [desc, 0, T(this.host.get_prop(desc, 'text', null, this)).length] }
  fcChunk(c: any[], kind: string, a: any, b: any): any[] {
    const text = T(this.host.get_prop(c[0], 'text', null, this)).slice(c[1], c[2]), x = noChunk(kind, text, a), y = b === null ? x : noChunk(kind, text, b)
    const sp = ch.spans(text, kind), r = ch.range(sp.length / 2, x, y)
    return r ? [c[0], c[1] + sp[2 * r[0]], c[1] + sp[2 * r[1] + 1]] : [c[0], c[1] + text.length, c[1] + text.length]
  }
  chunkProp(c: any[], name: string): any {
    if (this.host.get_chunk_prop) return this.host.get_chunk_prop(c[0], c[1], c[2], name)
    return name === 'text' ? T(this.host.get_prop(c[0], 'text', null, this)).slice(c[1], c[2]) : ''
  }
  setChunkProp(c: any[], name: string, v: string) { this.host.set_chunk_prop?.(c[0], c[1], c[2], name, v) }
  selectChunk(c: any[], mode: string) { this.host.select(c[0], mode, c[1], c[2]) }

  // ------------------------------------------------------------ the rest
  print(t: string) { this.output.push(t) }
  env(n: string): string { return n === '#' ? '0' : /^\d+$/.test(n) ? n === '0' ? 'xtalk' : '' : this.host.env?.(n) ?? '' }
  dialog(kind: string, sub: string, icon: string, prompt: string, extra: string[], title: string): any {
    const [it, res] = this.host.dialog(kind, sub, icon, prompt, extra, title)
    E.result = res
    return it
  }
  sortText(kind: string, text: string, desc: boolean, mode: string, by: ((p: string) => any) | null): string {
    const parts = pieces2(text, kind), d = ch.delim(kind)
    const key = (p: any): any => {
      if (by !== null) p = by(p)
      if (mode !== 'numeric') return T(p).toLowerCase()
      const n = typeof p === 'number' ? p : textNum(T(p))
      return n === null ? 0 : n
    }
    const keys = parts.map(key), order = parts.map((_, i) => i)
    order.sort((a, b) => { const x = keys[a], y = keys[b], c = x < y ? -1 : x > y ? 1 : 0; return desc ? -c : c })
    this.host.lastSort = [text, ch.spans(text, kind), order, d]
    const out = order.map(i => parts[i]).join(d)
    if (parts.length && d && text.endsWith(d)) {     // the last delimiter: a return stays at the end; a comma is one more, empty item
      if (kind !== 'item') return out + d
      return parts.includes('') && desc ? out : !desc ? d + out : out + d
    }
    return out
  }
}
void ENGINE_PROPS
