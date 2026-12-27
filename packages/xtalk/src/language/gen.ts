// The translator: one xTalk handler (the parser's tree) -> the text of a JavaScript function.
//
// - the handler's own variables are JavaScript variables; script locals and globals are cells ({v: value}) bound once;
// - a number stays a JavaScript number; it becomes text only where text is needed (T);
// - comparisons in `if` / `repeat while` are plain truths, not "true" / "false" text.
// The names the text uses (N, T, CP, aget...) are runtime.ts's helpers. Code run by name (`do`, value(), a handler that
// declares a global halfway down) is made in `frame` mode: its variables live in the frame, looked up by name.
import { XtError, isNumericText } from './values.ts'
import type { Node } from './parser.ts'

export const js = (s: any) => JSON.stringify(s)
export const jsName = (n: string) => n.replace(/[^A-Za-z0-9_]/g, c => '$' + c.charCodeAt(0).toString(36) + '_')

const NUMOPS: Record<string, (a: string, b: string) => string> = {
  '+': (a, b) => `(${a} + ${b})`, '-': (a, b) => `(${a} - ${b})`, '*': (a, b) => `(${a} * ${b})`,
  '/': (a, b) => `fdiv(${a}, ${b})`, div: (a, b) => `idiv(${a}, ${b})`, mod: (a, b) => `fmod(${a}, ${b})`, '^': (a, b) => `fpow(${a}, ${b})` }
const CMP = new Set(['=', '<>', '<', '>', '<=', '>='])
// built-in number functions written straight into the code: name -> [argument count (0: two or more), code]
export const NUMFNS: Record<string, [number, string]> = {
  trunc: [1, 'Math.trunc'], abs: [1, 'Math.abs'], sqrt: [1, 'fsqrt'], sin: [1, 'Math.sin'], cos: [1, 'Math.cos'],
  tan: [1, 'Math.tan'], atan: [1, 'Math.atan'], asin: [1, 'Math.asin'], acos: [1, 'Math.acos'], exp: [1, 'Math.exp'],
  ln: [1, 'Math.log'], log10: [1, 'Math.log10'], floor: [1, 'Math.floor'], ceiling: [1, 'Math.ceil'], round: [1, 'fround'],
  atan2: [2, 'Math.atan2'], min: [0, 'Math.min'], max: [0, 'Math.max'] }
const OWN_CMDS = new Set(['do', 'split', 'combine', 'filter', 'select'])
const CHUNK_PROPS = new Set(`textstyle textfont textsize textcolor foregroundcolor forecolor backgroundcolor backcolor
  textshift text htmltext linktext imagesource`.split(/\s+/))
export const chunkStyleProp = (n: string) => CHUNK_PROPS.has(n.toLowerCase().replace(/^effective /, ''))
export const ENGINE_PROPS = new Set(`altid angle arcangle armed armborder arrowsize autoarm autohilite backcolor backgroundcolor
  backpattern behavior blendlevel bordercolor borderwidth bottom bottomcolor bottomleft bottomright cantabort cantdelete
  cantmodify cantselect capstyle cardnames centered colors controls custompropertyset custompropertysets customkeys
  customproperties dashes decorations defaultbutton destroystack destroywindow disabled dontresize dontsearch dontwrap
  dropshadow dynamicpaths editmode effective enabled endarrow endvalue fillgradient filled fixedlineheight focuscolor forecolor
  foregroundcolor formattedheight formattedwidth formattedrect frame height hgrid hilite hilitecolor hilited hilitedbutton
  hilitedline hilitedlines hiliteborder hilitefill hiliteicon hilitepattern hscroll hscrollbar htmltext icon id imagedata ink
  label layer left linesize lineinc listbehavior location loc lockcursor locklocation lockloc lockscreen locktext long margins
  markerdrawn markerpoints menuhistory menuitems menulines menumode menuname minheight maxheight minwidth maxwidth mode
  multiplehilites name number opaque orientation owner pageinc pattern points polysides rect rectangle relativepoints resizable
  right rotation roundends roundradius scalefactor script scrollbarwidth selectedline selectedtext shadow shadowoffset
  sharedbehavior short showborder showfocusborder showicon showname showvalue startangle startarrow startvalue style text
  textalign textfont textheight textsize textstyle thumbposition thumbsize title tooltip top topleft topright traversalon threed
  unicodetext visible vgrid vscroll vscrollbar width wraparound`.split(/\s+/))

export const CONST: Record<string, string | number> = { empty: '', true: 'true', false: 'false', space: ' ', comma: ',', return: '\n', cr: '\n',
  lf: '\n', crlf: '\r\n', linefeed: '\n', eof: '\x04', quote: '"', tab: '\t', pi: Math.PI, colon: ':', slash: '/', backslash: '\\',
  null: '\0', formfeed: '\f', zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  arrow: 29, busy: 6, clock: 14, cross: 7, end: '\x04', endoffile: '\x04', hand: 28, help: 15, ibeam: 9, infinity: Infinity,
  none: 0, plus: 13, scrollbarfactor: 65535, watch: 14 }

class NeedFrame extends Error {}

// every node in a statement / expression tree
function walk(x: any, f: (n: any[]) => void) {
  if (!Array.isArray(x)) return
  if (typeof x[0] === 'string') f(x)
  for (const y of x) if (typeof y === 'object' && y !== null) walk(y, f)
}

// what the translation of a handler needs to know about its whole script
export class ScriptInfo {
  snames = new Set<string>()                         // script locals and constants
  consts = new Map<string, Node>()                   // a constant nothing writes to -> its literal (written into the code)
  sglobals: Record<string, string[]>
  sbelow: Record<string, string[]>
  constructor(handlers: Record<string, any>, top: Node[], sglobals = {}, sbelow = {}) {
    this.sglobals = sglobals
    this.sbelow = sbelow
    for (const st of top) {
      if (st[0] === 'local') for (const n of st[1]) this.snames.add(n.toLowerCase())
      else if (st[0] === 'constant') {
        this.snames.add(st[1].toLowerCase())
        let v = st[2]
        if (v[0] === 'un' && v[1] === '-' && v[2][0] === 'num') v = ['num', '-' + v[2][1]]
        if (v[0] === 'num' || v[0] === 'str') this.consts.set(st[1].toLowerCase(), v)
      }
    }
    if (!this.consts.size) return
    const gone = (n: any) => { if (typeof n === 'string') this.consts.delete(n.toLowerCase()) }
    const target = (t: any) => { while (t && t[0] === 'chunk') t = t[4]; if (t && (t[0] === 'var' || t[0] === 'idx')) gone(t[1]) }
    for (const k in handlers) {
      const [, , params, body] = handlers[k]
      params.forEach(gone)
      walk(body, nd => {
        switch (nd[0]) {
          case 'put': if (nd.length === 4) target(nd[3]); break
          case 'arith': case 'replace': target(nd[3]); break
          case 'sort': target(nd[2]); break
          case 'local': case 'global': if (Array.isArray(nd[1])) nd[1].forEach(gone); break
          case 'constant': gone(nd[1]); break
          case 'repeat': if (nd[1] === 'with') gone(nd[2][0]); else if (nd[1] === 'each') gone(nd[2][1]); break
          case 'delete': target(nd[1]); break
          case 'cmd': if (OWN_CMDS.has(nd[1]) || nd[1] === 'convert') for (const p of nd[2] || []) if (p[0] === 'e') target(p[1]); break
        }
      })
    }
  }
}

export interface Shadow { byref: Set<string>; numfns: boolean; own: Set<string> }    // what the loaded scripts define themselves

export class Gen {
  out: string[] = []
  n = 0
  loops: string[] = []                               // labels of the open repeats
  switches: string[] = []
  cls = new Map<string, string>()
  cellsS = new Set<string>()
  cellsG = new Set<string>()
  locals: string[] = []
  sure = new Set<string>()                           // locals that always hold something
  params: string[] = []
  info: ScriptInfo
  shadow: Shadow
  frame: boolean
  constructor(info: ScriptInfo, shadow: Shadow, frame: boolean) { this.info = info; this.shadow = shadow; this.frame = frame }

  tmp(b = 't') { return `_${b}${++this.n}` }
  emit(ind: number, s: string) { this.out.push('  '.repeat(ind) + s) }

  // ------------------------------------------------------------ names
  setup(hname: string, params: string[], body: Node[]) {
    const { info, cls } = this, h = hname.toLowerCase()
    this.params = params.map(p => p.toLowerCase())
    if (this.frame) return
    const P = new Set(this.params), G = new Set((info.sglobals[h] || []).filter(g => !P.has(g)))
    const D = new Set<string>(), used = new Set<string>(), hconst = new Set<string>(), deleted = new Set<string>()
    for (const st of body) {
      if (st[0] === 'global') for (const n of st[1]) G.add(n.toLowerCase())
      else if (st[0] === 'local') for (const n of st[1]) D.add(n.toLowerCase())
      else break
    }
    this.sure = new Set([...D, ...P])
    walk(body, nd => {
      const k = nd[0], a = nd[1]
      if (k === 'global' && Array.isArray(a)) { for (const n of a) if (!G.has(n.toLowerCase())) throw new NeedFrame('global after other lines') }
      else if (k === 'local' && Array.isArray(a)) {
        for (const x of a) {
          const n = x.toLowerCase()
          if (!D.has(n) && info.snames.has(n)) throw new NeedFrame('local hides a script local')
          D.add(n)
        }
      } else if ((k === 'var' || k === 'idx') && typeof a === 'string') used.add(a.toLowerCase())
      else if (k === 'repeat' && a === 'with') used.add(nd[2][0].toLowerCase())
      else if (k === 'repeat' && a === 'each') used.add(nd[2][1].toLowerCase())
      else if (k === 'try' && nd[2]) used.add(nd[2].toLowerCase())
      else if (k === 'constant') { hconst.add(a.toLowerCase()); used.add(a.toLowerCase()) }
      else if (k === 'dialog' || k === 'create' || (k === 'cmd' && IT_CMDS.has(a))) used.add('it')
      if (k === 'delete' && Array.isArray(a) && a[0] === 'var') deleted.add(a[1].toLowerCase())
      if (k === 'cmd' && a === 'do') this.sure.clear()                 // the code may delete a variable
    })
    for (const n of deleted) this.sure.delete(n)
    for (const n of [...D, ...P]) if (G.has(n)) throw new NeedFrame('a name is both global and local')
    const below = new Set(info.sbelow[h] || [])
    for (const n of new Set([...used, ...D, ...P])) {
      cls.set(n, G.has(n) ? 'G' : P.has(n) || D.has(n) ? 'L' : n === 'me' ? 'ME' : below.has(n) ? 'L'
        : info.consts.has(n) && !hconst.has(n) ? 'C' : info.snames.has(n) || hconst.has(n) ? 'S' : 'L')
    }
    this.globals = [...G]
    this.locals = [...cls].filter(x => x[1] === 'L').map(x => x[0]).sort()
  }
  globals: string[] = []

  klass(name: string): [string, string] {
    const n = name.toLowerCase()
    if (this.frame) return [n, n === 'me' ? 'ME' : 'F']
    const c = this.cls.get(n)
    if (c === undefined) throw new NeedFrame('unknown name ' + name)
    return [n, c]
  }
  cell(c: string, n: string) { (c === 'S' ? this.cellsS : this.cellsG).add(n); return `${c}_${jsName(n)}.v` }

  // ------------------------------------------------------------ expressions
  // a number written in the script: a whole one is a number at once, any other keeps its text (0.10 stays "0.10")
  lit(s: string): string { return /^-?(0|[1-9]\d{0,14})$/.test(s) && s !== '-0' ? (s[0] === '-' ? `(${s})` : s) : js(s) }
  numlit(s: string): string {
    const v = Number(s)
    return v !== v ? `N(${js(s)})` : v < 0 || Object.is(v, -0) ? `(${v})` : String(v)
  }
  isnum(e: Node): boolean {
    switch (e[0]) {
      case 'num': return true
      case 'bin': return e[1] in NUMOPS
      case 'un': return e[1] === '-' || e[1] === '+'
      case 'count': return true
      case 'call': return !this.shadow.numfns && this.numfn(e[1], e[2].length)
      case 'propof': return e[3] === null && e[2][0] !== 'obj' && this.numfn(e[1], 1) && e[1] !== 'min' && e[1] !== 'max'
      case 'var': { const n = e[1].toLowerCase(); return this.cls.get(n) === 'C' && this.info.consts.get(n)![0] === 'num' }
      case 'const': return typeof CONST[e[1]] === 'number'
    }
    return false
  }
  numfn(name: string, args: number) {
    const f = Object.hasOwn(NUMFNS, name.toLowerCase()) ? NUMFNS[name.toLowerCase()] : undefined
    return f !== undefined && (f[0] ? args === f[0] : args >= 2)
  }
  num(e: Node): string {                             // code for a JavaScript number
    switch (e[0]) {
      case 'num': return this.numlit(e[1])
      case 'const': if (typeof CONST[e[1]] === 'number') return e[1] === 'pi' ? 'Math.PI' : String(CONST[e[1]]); break
      case 'var': if (this.isnum(e)) return this.numlit(this.info.consts.get(e[1].toLowerCase())![1]); break
      case 'bin': if (e[1] in NUMOPS) return NUMOPS[e[1]](this.num(e[2]), this.num(e[3])); break
      case 'un': if (e[1] === '-') return `(-${this.num(e[2])})`; if (e[1] === '+') return this.num(e[2]); break
      case 'count': return `count(${this.txt(e[2])}, ${js(e[1])})`
      case 'call': if (this.isnum(e)) return `${NUMFNS[e[1].toLowerCase()][1]}(${e[2].map((a: Node) => this.num(a)).join(', ')})`; break
      case 'propof': if (this.isnum(e)) return `${NUMFNS[e[1].toLowerCase()][1]}(${this.num(e[2])})`; break
    }
    return `N(${this.val(e)})`
  }
  isBool(e: Node): boolean {
    return (e[0] === 'bin' && (CMP.has(e[1]) || e[1] === 'and' || e[1] === 'or' || BOOL2.has(e[1]) || e[1].startsWith('among'))) || (e[0] === 'un' && e[1] === 'not') || e[0] === 'isa' || e[0] === 'exists'
  }
  cond(e: Node): string {                            // code for a JavaScript truth
    const [k, op, l, r] = e
    if (k === 'bin') {
      if (op === 'and') return `(${this.cond(l)} && ${this.cond(r)})`
      if (op === 'or') return `(${this.cond(l)} || ${this.cond(r)})`
      if (CMP.has(op)) {
        if (this.isnum(l) && this.isnum(r)) {
          const a = this.num(l), b = this.num(r)
          switch (op) {
            case '=': return `feq(${a}, ${b})`
            case '<>': return `!feq(${a}, ${b})`
            case '<': return `flt(${a}, ${b})`
            case '>': return `fgt(${a}, ${b})`
            case '<=': return `fle(${a}, ${b})`
            default: return `fge(${a}, ${b})`
          }
        }
        if ((op === '=' || op === '<>') && r[0] === 'const' && r[1] === 'empty') return `${op === '=' ? '' : '!'}isEmpty(${this.val(l)})`
        if (op === '=' || op === '<>') return `${op === '=' ? '' : '!'}xeq(${this.val(l)}, ${this.val(r)})`
        return `(xcmp(${this.val(l)}, ${this.val(r)}) ${op} 0)`
      }
      if (op === 'among' || op.startsWith('among_')) return `among(${this.val(l)}, ${this.txt(r)}, ${js({ among: 'item', among_lines: 'line', among_words: 'word', among_chars: 'char' }[op as string])})`
      if (BOOL2.has(op)) return `${BOOL2.get(op)}(${this.txt(l)}, ${this.txt(r)})`
    }
    if (k === 'un' && op === 'not') return `!${this.cond(l)}`
    if (k === 'isa') return `isa(${this.val(op)}, ${js(l)})`
    if (k === 'exists') return `(rt.host.exists(${this.desc(op)}) !== ${l})`
    if (k === 'const') return op === 'true' ? 'true' : 'false'
    return `toBool(${this.val(e)})`
  }
  isText(e: Node): boolean {
    return e[0] === 'str' || e[0] === 'join' || (e[0] === 'bin' && (e[1] === '&' || e[1] === '&&')) || this.isBool(e) || e[0] === 'chunk'
      || (e[0] === 'const' && typeof CONST[e[1]] === 'string')
  }
  txt(e: Node): string {                             // code for text
    if (e[0] === 'num') return js(e[1])
    const c = this.val(e)
    return this.isText(e) || /^"([^"\\]|\\.)*"$/.test(c) ? c : `T(${c})`
  }
  container(name: string): string {                  // a variable read as an array holder
    const [n, c] = this.klass(name)
    switch (c) {
      case 'L': return this.sure.has(n) ? 'L_' + jsName(n) : `(L_${jsName(n)} ?? "")`
      case 'S': case 'G': return `(${this.cell(c, n)} ?? "")`
      case 'C': return '""'
      case 'F': return `rt.getArr(fr, ${js(n)})`
    }
    return '""'
  }
  keys(ks: Node[]): string {
    return ks.length === 1 ? `[${this.txt(ks[0])}]` : `KYS([${ks.map(x => this.txt(x)).join(', ')}])`
  }
  val(e: Node): string {                             // code for a value: text, a number or an array, never undefined
    if (e[0] === 'num') return this.lit(e[1])
    if (e[0] === 'var') {
      const [n, c] = this.klass(e[1])
      switch (c) {
        case 'L': return this.sure.has(n) ? 'L_' + jsName(n) : `(L_${jsName(n)} ?? ${js(e[1])})`
        case 'S': return `(${this.cell('S', n)} ?? ${js(e[1])})`
        case 'G': return `(${this.cell('G', n)} ?? "")`
        case 'C': { const v = this.info.consts.get(n)!; return v[0] === 'num' ? this.lit(v[1]) : js(v[1]) }
        case 'ME': return 'rt.meVal(fr)'
        default: return `rt.getvar(fr, ${js(e[1])})`
      }
    }
    if (this.isnum(e)) return this.num(e)
    if (this.isBool(e)) return `tb(${this.cond(e)})`
    switch (e[0]) {
      case 'str': return js(e[1])
      case 'const': return js(CONST[e[1]])
      case 'bin': {
        const op = e[1]
        if (op === '&') return `(${this.txt(e[2])} + ${this.txt(e[3])})`
        if (op === '&&') return `(${this.txt(e[2])} + " " + ${this.txt(e[3])})`
        if (op === 'bitand' || op === 'bitor' || op === 'bitxor') return `${op}(${this.val(e[2])}, ${this.val(e[3])})`
        throw new XtError('operator ' + op)
      }
      case 'un': return e[1] === 'bitnot' ? `bitnot(${this.val(e[2])})` : `N(${this.val(e[2])})`
      case 'join': return `(${e[1].map((x: Node) => this.txt(x)).join(' + "," + ')})`
      case 'idx': return e[2].length === 1 ? `aget1(${this.container(e[1])}, ${this.txt(e[2][0])})` : `aget(${this.container(e[1])}, ${this.keys(e[2])})`
      case 'chunk': {
        const [, kind, a, b, inner] = e
        if (b === null && a[0] !== 'ord') return `chunk1(${js(kind)}, ${this.txt(inner)}, ${this.num(a)})`
        return `chunkOf(${js(kind)}, ${this.txt(inner)}, ${this.pos(a)}, ${b === null ? 'null' : this.pos(b)})`
      }
      case 'prop': return e[1] === 'result' ? 'E.result' : `rt.prop(${js(e[1])}, fr)`
      case 'propkey': return `rt.propKey(${js(e[1])}, ${this.txt(e[2])})`
      case 'propof': return this.propof(e)
      case 'obj': return `rt.objValue(${js(e[1])}, ${this.desc(e)})`
      case 'countobj': return `rt.host.count(${js(e[1])}, ${this.txt(e[2])})`
      case 'url': return `rt.host.read_url(${js(e[1])}, ${this.txt(e[2])})`
      case 'call': return this.call(e)
    }
    throw new XtError('expression kind ' + e[0])
  }
  pos(e: Node): string { return e[0] === 'ord' ? js(e[1]) : this.num(e) }     // "middle" / "any", or a number

  isMe(e: Node) { return e[0] === 'var' && e[1].toLowerCase() === 'me' && this.klass('me')[1] === 'ME' }
  // code for the text naming an object (button "OK" of card 2)
  desc(e: Node): string {
    if (this.isMe(e)) return 'rt.meDesc(fr)'
    if (e[0] !== 'obj') return this.txt(e)
    const [, typ, ref, parent] = e
    let b: string
    if (ref[0] === 'this') b = parent !== null ? js('this ' + typ) : `rt.thisObj(${js(typ)})`
    else if (ref[0] === 'ord') b = js(ref[1] + ' ' + typ)
    else if (ref[0] === 'id') b = `(${js(typ + ' id ')} + ${this.txt(ref[1])})`
    else if (ref[0] === 'str') b = js(objName(typ, ref[1]))
    else b = `objName(${js(typ)}, ${this.val(ref)})`
    return parent === null ? b : `(${b} + " of " + ${parent[0] === 'obj' ? this.desc(parent) : this.txt(parent[1])})`
  }
  propCode(name: string): string {                   // `the tProp of x` may name the property by a variable
    if (name.includes(' ') || ENGINE_PROPS.has(name)) return js(name)
    const n = name.toLowerCase()
    if (this.frame) return `rt.propName(fr, ${js(name)})`
    const c = this.cls.get(n)
    if (c === undefined) {                           // not used as a variable here, but a script local or global may have the name
      if (this.info.snames.has(n)) return `pname(${js(name)}, ${this.cell('S', n)})`
      if (this.globals.includes(n)) return `pname(${js(name)}, ${this.cell('G', n)})`
      return js(name)
    }
    if (c === 'L') return `pname(${js(name)}, L_${jsName(n)})`
    return c === 'ME' ? js(name) : `pname(${js(name)}, ${this.val(['var', name])})`
  }
  // a chunk of an object's text (word 2 of line 1 of field "F") as code for [the object, start, end], or null
  fieldChunk(e: Node): string | null {
    if (e[0] === 'obj') return `rt.fcObj(${this.desc(e)})`
    if (e[0] !== 'chunk') return null
    const inner = this.fieldChunk(e[4])
    return inner && `rt.fcChunk(${inner}, ${js(e[1])}, ${this.pos(e[2])}, ${e[3] === null ? 'null' : this.pos(e[3])})`
  }
  propof(e: Node): string {
    const [, name, operand, key] = e
    if (operand[0] === 'chunk' && chunkStyleProp(name)) {
      const fc = this.fieldChunk(operand)
      if (fc) return `rt.chunkProp(${fc}, ${js(name)})`
    }
    const k = key === null ? 'null' : this.txt(key)
    if (operand[0] !== 'obj') return `rt.propOf(fr, ${js(name)}, ${this.propCode(name)}, ${this.isMe(operand) ? 'rt.meDesc(fr)' : this.val(operand)}, ${k})`
    return `rt.host.get_prop(${this.desc(operand)}, ${this.propCode(name)}, ${k})`
  }
  call(e: Node): string {
    const name: string = e[1], args: Node[] = e[2], n = name.toLowerCase()
    const back = this.shadow.byref.has(n) || ((n === 'matchtext' || n === 'binarydecode') && args.length > 2)
    const ex = args.map((a, i) => {
      if (((i === 0 && n === 'within') || (i === 1 && n === 'measuretext')) && (a[0] === 'obj' || this.isMe(a))) return this.desc(a)
      return back && a[0] === 'idx' ? `CP(${this.val(a)})` : this.val(a)
    })
    const sync = n === 'value' ? this.sync() : ''
    const code = `rt.fn(fr, ${js(name)}, ${js(n)}, [${ex.join(', ')}], ${back ? `[${args.map(a => this.setter(a)).join(', ')}]` : 'null'})`
    return sync ? `(${sync}, ${code})` : code
  }
  setter(node: Node): string {                       // a function that takes back what an @ parameter holds at its end
    if (!['var', 'idx', 'chunk', 'obj', 'propof', 'url'].includes(node[0]) || this.isMe(node)) return 'null'
    return `[${js(node[0])}, _v => { ${this.assign(node, '_v', 'into')} }]`
  }
  sync(): string {                                   // the handler's variables into its frame, for code that finds them by name
    return this.frame ? '' : `rt.sync(fr, [${this.locals.map(n => `${js(n)}, L_${jsName(n)}`).join(', ')}], ${js(this.globals)})`
  }

  // ------------------------------------------------------------ assignment
  setVar(name: string, code: string): string {
    const [n, c] = this.klass(name)
    switch (c) {
      case 'L': return `L_${jsName(n)} = ${code}`
      case 'S': case 'C': return `${this.cell('S', n)} = ${code}`
      case 'G': return `${this.cell('G', n)} = ${code}`
      case 'ME': return `rt.mePut(fr, ${code}, "into")`
    }
    return `rt.setvar(fr, ${js(n)}, ${code})`
  }
  cur(e: Node, f: 'T' | 'N'): string {               // what a variable holds, as put after / add see it: never set = empty
    if (e[0] !== 'var') return f === 'T' ? this.txt(e) : this.num(e)
    const [n, c] = this.klass(e[1])
    switch (c) {
      case 'L': return `${f}(L_${jsName(n)})`
      case 'S': case 'G': return `${f}(${this.cell(c, n)})`
      case 'F': return `${f}(rt.curvar(fr, ${js(n)}))`
    }
    return `${f}(${this.val(e)})`
  }
  assign(t: Node, v: string, mode: string): string { // code that puts the value code v into t
    switch (t[0]) {
      case 'var': {
        if (this.isMe(t)) return `rt.mePut(fr, ${v}, ${js(mode)})`
        if (mode === 'into') return this.setVar(t[1], v)
        return this.setVar(t[1], mode === 'after' ? `${this.cur(t, 'T')} + T(${v})` : `T(${v}) + ${this.cur(t, 'T')}`)
      }
      case 'idx': {
        const c = this.container(t[1])
        return this.setVar(t[1], t[2].length === 1 && mode === 'into' ? `aput1(${c}, ${this.txt(t[2][0])}, ${v})` : `aput(${c}, ${this.keys(t[2])}, ${v}, ${js(mode)})`)
      }
      case 'chunk': {
        const [, kind, a, b, inner] = t
        return this.assign(inner, `putChunk(${js(kind)}, ${this.cur(inner, 'T')}, ${this.pos(a)}, ${b === null ? 'null' : this.pos(b)}, T(${v}), ${js(mode)})`,
          inner[0] === 'obj' ? 'keep' : 'into')
      }
      case 'obj': return `rt.putObj(${this.desc(t)}, ${v}, ${js(mode)})`
      case 'propof': return `rt.host.set_prop(${this.desc(t[2])}, ${js(t[1])}, T(${v}), null)`
      case 'url': return `rt.putUrl(${js(t[1])}, ${this.txt(t[2])}, ${v}, ${js(mode)})`
    }
    return `cantPut(${v})`
  }

  // ------------------------------------------------------------ statements
  block(body: Node[], ind: number) { for (const s of body) this.st(s, ind) }

  st(s: Node, ind: number): void {
    const ln = (x: string) => this.emit(ind, x)
    switch (s[0]) {
      case 'put': {
        const [, e, mode, t] = s, raw = e[0] === 'var' || e[0] === 'idx' || e[0] === 'call' || e[0] === 'prop' || e[0] === 'propof' || e[0] === 'propkey'
        const code = raw && !this.isnum(e) ? `CP(${this.val(e)})` : this.val(e)
        if (t[0] === 'var' && mode === 'into') return ln(this.assign(t, code, mode))
        if (/^("([^"\\]|\\.)*"|\d+)$/.test(code)) return ln(this.assign(t, code, mode))
        const v = this.tmp('v')
        ln(`const ${v} = ${code}`)
        return ln(this.assign(t, v, mode))
      }
      case 'arith': return this.arith(s, ind)
      case 'if': return this.sIf(s, ind, '')
      case 'repeat': return this.repeat(s, ind)
      case 'switch': return this.sSwitch(s, ind)
      case 'try': return this.sTry(s, ind)
      case 'cmd': return this.cmd(s, ind)
      case 'return': return ln(`return ${this.val(s[1])}`)
      case 'exit':
        if (s[1] !== 'repeat') return ln('return ""')
        return ln(this.loops.length ? `break ${this.loops[this.loops.length - 1]}` : 'throw new XtError("exit repeat outside a repeat")')
      case 'next': return ln(this.loops.length ? `continue ${this.loops[this.loops.length - 1]}` : 'throw new XtError("next repeat outside a repeat")')
      case 'pass': return ln('return PASS')
      case 'break': return ln(this.switches.length ? `break ${this.switches[this.switches.length - 1]}` : 'throw new XtError("break outside a switch")')
      case 'throw': return ln(`throw new Thrown(${this.txt(s[1])})`)
      case 'print': return ln(`rt.print(${this.txt(s[1])})`)
      case 'global':
        for (const n of s[1]) {
          if (this.frame) ln(`rt.declareGlobal(fr, ${js(n.toLowerCase())})`)
          else ln(`if (${this.cell('G', n.toLowerCase())} === undefined) ${this.cell('G', n.toLowerCase())} = ""`)
        }
        return
      case 'local':
        s[1].forEach((x: string, i: number) => {
          const n = x.toLowerCase(), init = s[2][i]
          if (this.frame) ln(`fr.vars.set(${js(n)}, ${init !== null ? this.val(init) : `fr.vars.get(${js(n)}) ?? ""`})`)
          else if (init !== null) ln(`L_${jsName(n)} = ${this.val(init)}`)
          else if (!this.sure.has(n)) ln(`if (L_${jsName(n)} === undefined) L_${jsName(n)} = ""`)
        })
        return
      case 'constant': return ln(this.frame ? `rt.S.cell(${js(s[1].toLowerCase())}).v = ${this.val(s[2])}` : `${this.cell('S', s[1].toLowerCase())} = ${this.val(s[2])}`)
      case 'delete': return this.del(s[1], ind)
      case 'create': {
        const [, typ, inv, name, group] = s
        return ln(this.setVar('it', `rt.host.create(${js(typ)}, ${name === null ? '""' : this.txt(name)}, ${inv}, ${group === null ? 'null' : this.desc(group)})`))
      }
      case 'replace': {
        const a = this.tmp('a'), b = this.tmp('b'), c = this.tmp('c')
        ln(`const ${a} = ${this.txt(s[1])}, ${b} = ${this.txt(s[2])}, ${c} = ${this.txt(s[3])}`)
        return ln(`if (${a} !== "") { ${this.assign(s[3], `${c}.split(${a}).join(${b})`, 'into')} }`)
      }
      case 'setprop': return this.setprop(s, ind)
      case 'sort': {
        const [, kind, t, desc, mode, by] = s
        let f = 'null'
        if (by !== null) {
          const p = this.tmp('p')
          const has = !this.frame && this.cls.has('each')
          f = `${p} => { ${this.frame ? `fr.vars.set("each", ${p}); ` : has ? this.setVar('each', p) + '; ' : ''}return ${this.val(by)} }`
        }
        return ln(this.assign(t, `rt.sortText(${js(kind)}, ${this.txt(t)}, ${desc}, ${js(mode)}, ${f})`, t[0] === 'obj' ? 'sort' : 'into'))
      }
      case 'dialog': {
        const [, kind, sub, icon, prompt, extra, title] = s
        return ln(this.setVar('it', `rt.dialog(${js(kind)}, ${js(sub)}, ${js(icon)}, ${this.txt(prompt)}, [${extra.map((x: Node) => this.txt(x)).join(', ')}], ${this.txt(title)})`))
      }
    }
    throw new XtError('statement ' + s[0])
  }

  arith(s: Node, ind: number) {
    const [, op, e, t] = s, a = this.tmp('a')
    const calc = (cur: string) => op === 'divide' ? `adiv(${cur}, ${a})` : `${cur} ${{ add: '+', subtract: '-', multiply: '*' }[op as string]} ${a}`
    this.emit(ind, `const ${a} = ${this.num(e)}`)
    if (t[0] === 'idx') {
      const k = this.tmp('k'), one = t[2].length === 1
      this.emit(ind, `const ${k} = ${one ? this.txt(t[2][0]) : this.keys(t[2])}`)
      const c = this.container(t[1])
      return this.emit(ind, this.setVar(t[1], one ? `aput1(${c}, ${k}, ${calc(`N(aget1(${c}, ${k}))`)})` : `aput(${c}, ${k}, ${calc(`N(aget(${c}, ${k}))`)}, "into")`))
    }
    this.emit(ind, this.assign(t, calc(this.cur(t, 'N')), 'into'))
  }
  sIf(s: Node, ind: number, pre: string): void {
    const [, cond, then, els] = s
    this.emit(ind, `${pre}if (${this.cond(cond)}) {`)
    this.block(then, ind + 1)
    if (els.length === 1 && els[0][0] === 'if') return this.sIf(els[0], ind, '} else ')
    if (els.length) { this.emit(ind, '} else {'); this.block(els, ind + 1) }
    this.emit(ind, '}')
  }
  repeat(s: Node, ind: number) {
    const [, kind, p, body] = s, lab = this.tmp('R')
    const open = (x: string) => this.emit(ind, `${lab}: ${x} {`)
    this.emit(ind, '{')
    if (kind === 'forever') open('for (;;)')
    else if (kind === 'while') open(`while (${this.cond(p)})`)
    else if (kind === 'until') open(`while (!${this.cond(p)})`)
    else if (kind === 'times') { const i = this.tmp('i'); open(`for (let ${i} = Math.trunc(${this.num(p)}); ${i} > 0; ${i}--)`) }
    else if (kind === 'with') {
      const [v, a, b, step, down] = p, x = this.tmp('x'), e = this.tmp('e'), st = this.tmp('s')
      // a step that points away from the end gives no passes; LiveCode runs one step past the end
      this.emit(ind, `let ${x} = ${this.num(a)}`)
      this.emit(ind, `const ${e} = ${this.num(b)}${step === null ? '' : `, ${st} = ${this.num(step)}`}`)
      const inc = step === null ? (down ? '-1' : '1') : st, dn = `${x} > ${e} + ${inc}`, up = `${x} < ${e} + ${inc}`
      open(`while (${step === null ? (down ? dn : up) : down ? `${st} < 0 && ${dn}` : `(${st} > 0 && ${up}) || (${st} < 0 && ${dn})`})`)
      this.emit(ind + 1, this.setVar(v, x))
      this.emit(ind + 1, `${x} += ${inc}`)
    } else {
      const [ck, v, e] = p, k = this.tmp('k')
      const kind2 = ck === 'chars' || ck.startsWith('character') ? 'char' : ck.replace(/s+$/, '')
      open(`for (const ${k} of ${kind2 === 'element' ? `elements(${this.val(e)})` : kind2 === 'key' ? `keysOf(${this.val(e)})` : `pieces(${this.txt(e)}, ${js(kind2)})`})`)
      this.emit(ind + 1, this.setVar(v, k))
    }
    this.emit(ind + 1, 'rt.pass()')                  // lets the host stop a repeat that never ends
    this.loops.push(lab)
    this.block(body, ind + 1)
    this.loops.pop()
    this.emit(ind, '}}')
  }
  // the first case that matches (else the default) starts; bodies fall through until a break: JavaScript's own switch does that
  sSwitch(s: Node, ind: number) {
    const [, subject, cases, def, dpos] = s, lab = this.tmp('W'), sv = this.tmp('v'), go = this.tmp('g')
    const segs: [Node[] | null, Node[]][] = cases.map((c: Node) => [c[0], c[1]])
    if (def !== null) segs.splice(dpos, 0, [null, def])
    this.emit(ind, `${lab}: {`)
    if (subject) this.emit(ind + 1, `const ${sv} = fold(${this.txt(subject)})`)
    this.emit(ind + 1, `const ${go} = ` + segs.map(([vals], j) => vals === null ? '' : vals.map(v =>
      subject ? `fold(${this.txt(v)}) === ${sv}` : this.cond(v)).join(' || ') + ` ? ${j} : `).join('') + (def === null ? segs.length : dpos))
    this.emit(ind + 1, `switch (${go}) {`)
    this.switches.push(lab)
    segs.forEach(([, body], j) => {
      this.emit(ind + 1, `case ${j}: {`)
      this.block(body, ind + 2)
      this.emit(ind + 1, '}')
    })
    this.switches.pop()
    this.emit(ind + 1, '}')
    this.emit(ind, '}')
  }
  sTry(s: Node, ind: number) {
    const [, body, v, c, fin] = s, has = v !== null || c.length > 0
    if (!has && !fin.length) return this.block(body, ind)
    this.emit(ind, 'try {')
    this.block(body, ind + 1)
    if (has) {
      const e = this.tmp('e')
      this.emit(ind, `} catch (${e}) {`)
      this.emit(ind + 1, `const ${e}t = caught(${e})`)
      if (v) this.emit(ind + 1, this.setVar(v, `${e}t`))
      this.block(c, ind + 1)
    }
    if (fin.length) { this.emit(ind, '} finally {'); this.block(fin, ind + 1) }
    this.emit(ind, '}')
  }
  del(t: Node, ind: number) {
    const ln = (x: string) => this.emit(ind, x)
    if (t[0] === 'var') {
      const [n, c] = this.klass(t[1])
      return ln(c === 'L' ? `L_${jsName(n)} = undefined` : c === 'F' ? `rt.deleteVar(fr, ${js(n)})` : this.setVar(t[1], '""'))
    }
    if (t[0] === 'idx') return ln(`adel(${this.container(t[1])}, ${this.keys(t[2])})`)
    if (t[0] === 'chunk') {
      const [, kind, a, b, inner] = t
      return ln(this.assign(inner, `cutChunk(${js(kind)}, ${this.txt(inner)}, ${this.pos(a)}, ${b === null ? 'null' : this.pos(b)})`, inner[0] === 'obj' ? 'keep' : 'into'))
    }
    if (t[0] === 'obj') return ln(`rt.host.delete_obj(${this.desc(t)})`)
    if (t[0] === 'url' && (t[1] === 'file' || t[1] === 'binfile')) return ln(`rt.host.delete_file(${this.txt(t[2])})`)
    ln(`throw new XtError("delete: can't delete that")`)
  }
  setprop(s: Node, ind: number) {
    const [, name, obj, key, e] = s, ln = (x: string) => this.emit(ind, x)
    if (obj === null) return ln(key === null ? `rt.setGlobalProp(${js(name)}, ${this.txt(e)})` : `rt.setPropKey(${js(name)}, ${this.txt(key)}, ${this.txt(e)})`)
    const v = this.tmp('v')
    ln(`const ${v} = CP(${this.val(e)})`)
    if (obj[0] === 'chunk' && chunkStyleProp(name)) {
      const fc = this.fieldChunk(obj)
      if (fc) return ln(`rt.setChunkProp(${fc}, ${js(name)}, T(${v}))`)
    }
    ln(`E.result = rt.host.set_prop(${this.desc(obj)}, ${this.propCode(name)}, ${v}, ${key === null ? 'null' : this.txt(key)}) || ""`)
  }

  // ---- commands
  cmd(s: Node, ind: number) {
    const [, name, parts] = s, own = OWN_CMDS.has(name)
    if (own && !this.shadow.own.has(name)) return this.ownCmd(name, parts, ind)
    if (own) {
      this.emit(ind, `if (rt.hasHandler(${js(name)})) {`)
      this.generic(name, parts, ind + 1)
      this.emit(ind, '} else {')
      this.ownCmd(name, parts, ind + 1)
      return this.emit(ind, '}')
    }
    this.generic(name, parts, ind)
  }
  generic(name: string, parts: Node[], ind: number) {
    const nodes = parts.filter(p => p[0] === 'e').map(p => p[1])
    const layout = parts.every(p => p[0] === 'e') ? 'null' : js(parts.map(p => p[0] === 'e' ? null : p[1]))
    const vals = nodes.map(n => n[0] === 'obj' || this.isMe(n) ? this.desc(n) : this.val(n)).join(', ')
    const back = nodes.map((n, i) => [i, n]).filter(([, n]) => !this.isMe(n) && (n[0] === 'var' || n[0] === 'idx' || (n[0] === 'chunk' && name === 'convert')))
    const call = `rt.cmd(fr, ${js(name)}, [${vals}], ${layout}, ${nodes.some(n => n[0] !== 'var' && n[0] !== 'str' && n[0] !== 'num') ? js(nodes.map(n => n[0])) : 'null'})`
    if (back.length) {
      const r = this.tmp('r')
      this.emit(ind, `const ${r} = ${call}`)
      this.emit(ind, `if (${r} !== null) {`)
      for (const [i, n] of back) this.emit(ind + 1, `if (${r}[${i}] !== undefined) { ${this.assign(n, `${r}[${i}]`, 'into')} }`)
      this.emit(ind, '}')
    } else this.emit(ind, call)
    if (IT_CMDS.has(name)) this.emit(ind, `if (E.it !== undefined) { ${this.setVar('it', 'E.it')}; E.it = undefined }`)
  }
  ownCmd(name: string, parts: Node[], ind: number) {
    const ln = (x: string) => this.emit(ind, x)
    if (name === 'do') {
      if (!parts.length || parts[0][0] !== 'e') throw new XtError('do without code')
      const d = this.tmp('d'), r = this.tmp('r')
      ln(`const ${d} = ${this.txt(parts[0][1])}`)
      ln(`let ${r}`)
      if (this.frame) ln(`${r} = rt.doText(fr, ${d})`)
      else {
        ln(this.sync())
        const back = this.locals.map(n => `L_${jsName(n)} = fr.vars.get(${js(n)})`)
        ln(`try { ${r} = rt.doText(fr, ${d}) } finally { ${back.join('; ')} }`)
      }
      return ln(`if (${r} !== undefined) return ${r}`)
    }
    if (name === 'split' || name === 'combine') {
      const [target, mode, d1, d2] = splitForm(parts)
      const ds = [d1, d2].map(d => d === null ? 'null' : this.txt(d))
      return ln(this.assign(target, `${name}Value(${this.val(target)}, ${js(mode)}, ${ds[0]}, ${ds[1]})`, 'into'))
    }
    if (name === 'filter') {
      let i = 0, kind = 'line'
      const p0 = parts[0]
      if (p0 && p0[0] === 'e' && p0[1][0] === 'var' && /^(lines|items)$/i.test(p0[1][1]) && parts[1] && parts[1][1] === 'of') { kind = p0[1][1].toLowerCase().slice(0, -1); i = 2 }
      const target = parts[i]?.[1], neg = parts[i + 1]?.[1] === 'without'
      let rest = parts.slice(i + 2), regex = false
      while (rest.length > 1 && rest[0][0] === 'e' && rest[0][1][0] === 'var' && /^(regex|wildcard|pattern)$/i.test(rest[0][1][1]) && rest[1][0] === 'e') {
        regex ||= rest[0][1][1].toLowerCase() === 'regex'
        rest = rest.slice(1)
      }
      if (!target || !rest.length || rest[0][0] !== 'e') throw new XtError('filter form')
      const dest = rest.length >= 3 && rest[1][1] === 'into' ? rest[2][1] : target
      return ln(this.assign(dest, `filterText(${this.txt(target)}, ${js(kind)}, ${this.txt(rest[0][1])}, ${neg}, ${regex})`, 'into'))
    }
    // select after text of field F, select char a to b of F, select empty
    const ws = parts.filter(p => p[0] === 'w').map(p => p[1]), n = parts.filter(p => p[0] === 'e').map(p => p[1])[0]
    const mode = js(ws[0] === 'after' || ws[0] === 'before' ? ws[0] : 'all')
    if (!n || (n[0] === 'const' && n[1] === 'empty')) return ln('rt.host.select(null, "none", 0, 0)')
    if (n[0] === 'propof' && n[1] === 'text') return ln(`rt.host.select(${this.desc(n[2])}, ${mode}, 0, 0)`)
    if (n[0] === 'chunk') {
      const fc = this.fieldChunk(n)                  // char 3 of pField: the variable holds the field's name
      const code = fc || `rt.fcChunk(rt.fcObj(${this.txt(n[4])}), ${js(n[1])}, ${this.pos(n[2])}, ${n[3] === null ? 'null' : this.pos(n[3])})`
      return ln(`rt.selectChunk(${code}, ${mode})`)
    }
  }
}
const IT_CMDS = new Set(['dispatch', 'group', 'read', 'request'])
const BOOL2 = new Map([['contains', 'xhas'], ['begins', 'xbegins'], ['ends', 'xends'], ['in', 'xin'], ['within', 'xwithin']])

export function objName(typ: string, v: string): string {
  if (typ === 'stack' && v.startsWith('stack "') && v.endsWith('"')) return v       // stack (the defaultStack): already a name
  return /^-*\d+$/.test(v) ? `${typ} ${v}` : `${typ} "${v}"`
}

// split / combine <var> by|with|using <d1> [and <d2>] | by row | by column | [by <d>] as set
export function splitForm(parts: Node[]): [Node, string, Node | null, Node | null] {
  if (!parts.length || parts[0][0] !== 'e') throw new XtError('split: no variable')
  let rest = parts.slice(1), mode = 'delim', d1: Node | null = null, d2: Node | null = null
  if (rest.length > 1 && rest[0][0] === 'w' && ['by', 'with', 'using'].includes(rest[0][1]) && rest[1][0] === 'e') {
    const e = rest[1][1]
    if (e[0] === 'var' && /^(row|column)$/i.test(e[1])) mode = e[1].toLowerCase()
    else if (e[0] === 'bin' && e[1] === 'and') { d1 = e[2]; d2 = e[3] }
    else d1 = e
    rest = rest.slice(2)
  }
  if (rest.length > 1 && rest[0][1] === 'as' && rest[1][0] === 'e' && rest[1][1][0] === 'var' && rest[1][1][1].toLowerCase() === 'set') { mode = 'set'; rest = rest.slice(2) }
  if (rest.length || (mode === 'delim' && d1 === null)) throw new XtError('split: form not known')
  return [parts[0][1], mode, d1, d2]
}

// the text of a function (fr) for one handler; helpers and cells are the names it expects around it
export function genHandler(info: ScriptInfo, shadow: Shadow, name: string, params: string[], body: Node[], byref: number[]): { code: string; frame: boolean } {
  for (const frame of [false, true]) {
    const g = new Gen(info, shadow, frame)
    try {
      g.setup(name, params, body)
      g.block(body, 2)
      const head: string[] = [], pre: string[] = []
      if (frame) {
        const G = (info.sglobals[name.toLowerCase()] || []).filter(x => !g.params.includes(x))
        head.push(`rt.openFrame(fr, ${js(g.params)}, ${js(byref)}, ${js(G)}, ${js(info.sbelow[name.toLowerCase()] || null)})`)
      } else {
        g.params.forEach((p, i) => { if (g.params.lastIndexOf(p) === i) head.push(byref.includes(i) ? `let L_${jsName(p)} = fr.args[${i}] ?? ""` : `let L_${jsName(p)} = arg(fr.args[${i}])`) })
        const free = g.locals.filter(n => !g.params.includes(n))
        if (free.length) head.push('let ' + free.map(n => `L_${jsName(n)}${g.sure.has(n) ? ' = ""' : ''}`).join(', '))
        for (const n of [...g.cellsS].sort()) pre.push(`const S_${jsName(n)} = rt.S.cell(${js(n)})`)
        for (const n of g.cellsG) pre.push(`const G_${jsName(n)} = rt.G.cell(${js(n)})`)
      }
      const back = byref.filter(i => i < g.params.length).map(i => `${i}: ${frame ? `fr.vars.get(${js(g.params[i])}) ?? ""` : `L_${jsName(g.params[i])} ?? ""`}`)
      const code = [...pre, `return function h_${jsName(name)}(fr) {`, ...head.map(x => '  ' + x), ...(back.length ? ['  try {'] : []), ...g.out,
        ...(back.length ? [`  } finally { fr.refs = { ${back.join(', ')} } }`] : []), '  return ""', '}'].join('\n')
      return { code, frame }
    } catch (e) {
      if (!(e instanceof NeedFrame) || frame) throw e
    }
  }
  throw new Error('unreachable')
}
// statements (`do`) or an expression (value()) that run in an existing frame
export function genText(info: ScriptInfo, shadow: Shadow, tree: Node | Node[], isExpr: boolean): string {
  const g = new Gen(info, shadow, true)
  if (isExpr) return `return function(fr) { return ${g.val(tree)} }`
  g.block(tree as Node[], 1)
  return `return function(fr) {\n${g.out.join('\n')}\n}`
}
void isNumericText
