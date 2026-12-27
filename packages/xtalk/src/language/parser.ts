// Tokenizer and parser: xTalk text -> small arrays (the tree). A port of xtalk_py/xtalk/parser.py, node for node:
// test/parser_same.mjs checks that both give the same tree for every script.
//
// Expressions  ['str',s] ['num',s] ['var',name] ['const',name] ['call',name,args] ['bin',op,l,r] ['un',op,e]
//              ['chunk',kind,a,b,inner] ['count',kind,e] ['prop',name] ['propkey',name,key] ['idx',base,keys] ...
import { XtError } from './values.ts'
import { LOCAL, DECLARE, REPEAT, TARGET, TARGET_MULDIV, TARGET_KEY, TARGET_CHUNK } from './reserved_names.ts'

export type Node = any[]
type Tok = [string, string, number]
const words = (s: string) => new Set(s.trim().split(/\s+/))

export const CHUNKS: Map<string, string> = new Map(Object.entries({
  char: 'char', chars: 'char', character: 'char', characters: 'char', byte: 'char', bytes: 'char', codepoint: 'char',
  codepoints: 'char', word: 'word', words: 'word', item: 'item', items: 'item', line: 'line', lines: 'line' }))
export const ORDINALS: Map<string, number> = new Map(Object.entries({
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10, last: -1, middle: 0, any: 0 }))
export const OBJTYPES = words(`button btn field fld graphic grc image img group grp card cd stack background bkgnd bg player
  scrollbar widget control audioclip videoclip menu sprite window wd`)
const OBJPLURAL = words('buttons fields graphics images groups cards controls players stacks scrollbars widgets backgrounds')
const PREPS = words(`to in of with into from by at for after before as on without using where and or seconds second
  milliseconds millisecond ticks tick`)
const KNOWN_PROPS = words(`width height left right top bottom loc location rect name id label text visible style topleft
  bottomright script hilite enabled number foregroundcolor backgroundcolor selectedline imagedata rotation opaque`)
const PROP_ADJ = words('short long abbreviated abbrev effective default system internet detailed')
export const CONSTANTS = words(`empty true false space comma return cr lf quote tab pi colon slash backslash null zero one two
  three four five six seven eight nine ten formfeed crlf linefeed eof arrow busy clock cross end endoffile hand help ibeam
  infinity none plus scrollbarfactor watch`)
const NOT_EXPR = words('to of into after before then else with by from in and or is step times for down mod div')
const HANDLER_WORDS = words('on command function private getprop setprop')
const SEND_STATEMENTS = words(`add answer ask beep call cancel choose click close combine convert copy create cut delete
  disable dispatch divide do drag edit enable exit export filter find flush focus get global go grab hide hilite if import
  insert intersect launch load local lock mark move multiply open paste pass play pop post print push put quit read remove
  rename repeat replace request reset return revert rotate save select send set show sort split start stop subtract switch
  throw try type undo union unload unlock unmark visual wait write`)
const FILE_CMDS = words('open close write read')
const FILE_WORDS = words('read write append update text binary until eof')
const CREATE_TYPES: Map<string, string> = new Map(Object.entries({
  graphic: 'graphic', grc: 'graphic', button: 'button', btn: 'button', field: 'field', fld: 'field', image: 'image',
  img: 'image', scrollbar: 'scrollbar', scroll: 'scrollbar', group: 'group', grp: 'group', player: 'player', card: 'card',
  cd: 'card', stack: 'stack' }))
const DIALOG_ICONS = words('information question error warning')
const DIALOG_KINDS = words('file files folder folders color colour printer page effect record password')
const FN_OF = words('keys length abs sqrt trunc round toupper tolower average sum')

const TOKEN = /([ \t\r]+)|(\\[ \t\r]*(?:(?:--|#|\/\/)[^\n]*|\/\*[^\n]*?\*\/[ \t\r]*)?\n)|(\/\*[^]*?\*\/)|((?:--|#|\/\/)[^\n]*)|(\n)|("[^"\n]*")|((?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)|(\$(?:[A-Za-z_][A-Za-z0-9_]*|\d+|#))|([A-Za-z_][A-Za-z0-9_']*(?:\.[A-Za-z0-9_]+)*)|(<=|>=|<>|&&|[&+\-*\/^=<>(),\[\]])|([^])/y
const KIND = ['', 'ws', 'cont', 'block', 'comment', 'nl', 'str', 'num', 'env', 'id', 'op', 'other']

const countNl = (s: string) => { let n = 0; for (let i = s.indexOf('\n'); i >= 0; i = s.indexOf('\n', i + 1)) n++; return n }

export function tokenize(text: string): Tok[] {
  const toks: Tok[] = []
  let line = 1
  text = text.replace(/\r\n/g, '\n')
  const re = new RegExp(TOKEN.source, 'y')
  let m: RegExpExecArray | null
  while (re.lastIndex < text.length && (m = re.exec(text))) {
    let g = 1
    while (m[g] === undefined) g++
    const s = m[g]
    if (g === 1 || g === 4) continue
    if (g === 2 || g === 3) line += countNl(s)
    else if (g === 5) { toks.push(['nl', '\n', line]); line++ }
    else if (g === 6) toks.push(['str', s.slice(1, -1), line])
    else toks.push([g === 11 ? 'op' : KIND[g], s, line])
  }
  toks.push(['nl', '\n', line], ['eof', '', line])
  return toks
}

const isWord = (p: any, w: string) => p !== undefined && p[0] === 'w' && p[1] === w

export class Parser {
  t: Tok[]
  low: string[]
  i = 0
  moreConsts: Node[] = []
  noProp = 0
  sglobals: string[] = []
  sgOf: Record<string, string[]> = {}
  hasSg = false

  constructor(text: string) {
    this.t = tokenize(text)
    this.low = this.t.map(x => x[0] === 'id' ? x[1].toLowerCase() : '')      // the word in lower case, '' when it is no word
  }

  peek(o = 0): Tok { return this.t[Math.min(this.i + o, this.t.length - 1)] }
  lw(o = 0): string { return this.low[Math.min(this.i + o, this.t.length - 1)] }
  isWord(w: string, o = 0): boolean { return this.lw(o) === w }
  isOp(op: string, o = 0): boolean { const k = this.peek(o); return k[0] === 'op' && k[1] === op }
  next(): Tok { const k = this.t[this.i]; if (!k) this.err('unexpected end'); this.i++; return k }
  accept(...ws: string[]): string | null {
    const w = this.lw()
    if (w !== '' && ws.includes(w)) { this.i++; return w }
    return null
  }
  expect(w: string) { if (!this.accept(w)) this.err(`expected "${w}"`) }
  acceptOp(op: string): boolean { if (this.isOp(op)) { this.i++; return true } return false }
  expectOp(op: string) { if (!this.acceptOp(op)) this.err(`expected "${op}"`) }
  err(msg: string): never { const [, s, line] = this.peek(); throw new XtError(`line ${line}: ${msg} (at '${s}')`) }
  atEnd(): boolean { const k = this.peek()[0]; return k === 'nl' || k === 'eof' }

  varName(name: string, code: number | null, table: Map<string, number>): string {
    const c = table.get(name.toLowerCase())
    if (c !== undefined) {
      const what = CONSTANTS.has(name.toLowerCase()) ? 'a constant' : 'a LiveCode word'
      throw new XtError(`line ${this.peek()[2]}: "${name}" is ${what} and cannot name a variable here (LiveCode error ${code ?? c})`)
    }
    return name
  }
  varTarget(e: Node, table = TARGET, code: number | null = null): Node {
    let t = e
    while (t[0] === 'chunk') { t = t[4]; table = TARGET_CHUNK }
    if (t[0] === 'idx') this.varName(t[1], code, TARGET_KEY)
    else if (t[0] === 'const' || t[0] === 'var') this.varName(t[1], code, table)
    return e
  }
  skipNl() { while (this.peek()[0] === 'nl') this.i++ }
  endStmt() { if (!this.atEnd()) this.err('unexpected word'); this.skipNl() }

  // ---- script
  script(): Record<string, any> {
    const handlers: Record<string, any> = {}, top: Node[] = [], errors: string[] = []
    const spans: Record<string, [number, number, number]> = {}
    this.skipNl()
    while (this.peek()[0] !== 'eof') {
      const start = this.i
      try {
        const key = this.oneItem(handlers, top)
        if (key) spans[key] = [start, this.i, top.length]
      } catch (e) {                                  // a handler that doesn't parse costs that handler only
        if (!(e instanceof XtError)) throw e
        errors.push(e.message)
        this.i = Math.max(this.i, start + 1)
        while (this.peek()[0] !== 'eof' && !(this.peek()[0] === 'nl' && HANDLER_WORDS.has(this.lw(1)))) this.i++
        this.skipNl()
      }
    }
    if (top.length) handlers['#top'] = top
    if (errors.length) handlers['#errors'] = errors
    if (this.hasSg) handlers['#sglobals'] = this.sgOf
    const below = this.declaredBelow(top, spans)
    if (below) handlers['#sbelow'] = below
    return handlers
  }

  declaredBelow(top: Node[], spans: Record<string, [number, number, number]>) {
    const first = new Map<string, number>()
    top.forEach((st, k) => {
      if (st[0] === 'local' || st[0] === 'constant')
        for (const n of st[0] === 'local' ? st[1] : [st[1]]) if (!first.has(n.toLowerCase())) first.set(n.toLowerCase(), k)
    })
    const out: Record<string, string[]> = {}
    let any = false
    for (const key in spans) {
      const [a, b, above] = spans[key]
      const late = [...first].filter(x => x[1] >= above).map(x => x[0])
      if (!late.length) continue
      const named = new Set(this.low.slice(a, b))
      const both = late.filter(n => named.has(n))
      if (both.length && !named.has('constant')) { out[key] = both.sort(); any = true }
    }
    return any ? out : null
  }

  oneItem(handlers: Record<string, any>, top: Node[]): string | undefined {
    if (this.isWord('script') && this.peek(1)[0] === 'str') {
      while (this.peek()[0] !== 'nl') this.i++
      this.skipNl()
      return
    }
    if (this.isWord('global') || this.isWord('local') || this.isWord('constant')) {
      const st = this.statement()
      top.push(st, ...this.moreConsts)
      this.moreConsts = []
      if (st[0] === 'global') for (const n of st[1]) if (!this.sglobals.includes(n.toLowerCase())) this.sglobals.push(n.toLowerCase())
      this.skipNl()
      return
    }
    const priv = this.accept('private')
    let kind = this.accept('on', 'command', 'function', 'getprop', 'setprop')
    if (!kind && !priv) {                            // a line outside any handler: LiveCode ignores it
      while (!this.atEnd()) this.i++
      this.skipNl()
      return
    }
    if (!kind) this.err('expected a handler (on, command, function)')
    const name = this.next()[1]
    const params: string[] = [], byref: number[] = []
    while (this.peek()[0] !== 'nl') {
      const [k, s] = this.next()
      if (k === 'op' && s === '@') byref.push(params.length)
      else if (k === 'id') params.push(this.varName(s, 170, DECLARE))
    }
    this.skipNl()
    const body = this.block(['end'])
    this.expect('end')
    this.next()
    this.skipNl()
    kind = kind === 'function' ? 'function' : 'command'
    const key = name.toLowerCase()
    handlers[key] = [kind, name, params, body, byref]
    if (this.sglobals.length) { this.sgOf[key] = this.sglobals.slice(); this.hasSg = true }
    return key
  }

  block(stops: string[]): Node[] {
    const out: Node[] = []
    this.skipNl()
    while (!(this.lw() !== '' && stops.includes(this.lw())) && this.peek()[0] !== 'eof') {
      out.push(this.statement())
      this.skipNl()
    }
    return out
  }

  // ---- statements
  statement(): Node {
    const k = this.peek()
    if (k[0] !== 'id') this.err('expected a command')
    const w = this.lw(), m = STATEMENTS[w]
    this.i++
    if (m) {
      const r = m.call(this)
      if (w !== 'if' && w !== 'repeat' && w !== 'switch' && w !== 'try') this.endStmt()
      return r
    }
    const r = ['cmd', w, this.fileParts(w, this.cmdParts())]
    this.endStmt()
    return r
  }
  statementNoend(): Node {
    const k = this.peek(), w = k[1].toLowerCase(), m = STATEMENTS[w]
    this.i++
    if (m && k[0] === 'id') return m.call(this)
    return ['cmd', w, this.fileParts(w, this.cmdParts())]
  }
  cmdParts(): Node[] {
    const parts: Node[] = []
    if (this.isWord('function') && this.i && this.lw(-1) === 'dispatch') { this.i++; parts.push(['e', ['str', 'function']]) }
    while (!this.atEnd() && !this.isWord('else')) {
      const [k, s] = this.peek()
      if (k === 'id' && PREPS.has(this.lw())) { parts.push(['w', s.toLowerCase()]); this.i++ }
      else if (k === 'op' && s === ',') { parts.push(['w', ',']); this.i++ }
      else if (this.startsExpr()) parts.push(['e', this.expr()])
      else { parts.push(['w', s.toLowerCase()]); this.i++ }
    }
    return parts
  }

  // send "Name a, b" to X: a and b are worked out by the sender when it sends
  sendParts(parts: Node[]): Node[] {
    if (!parts.length || parts[0][0] !== 'e' || parts[0][1][0] !== 'str') return parts
    const t: string = parts[0][1][1].trim(), sp = t.indexOf(' ')
    const name = sp < 0 ? t : t.slice(0, sp), rest = sp < 0 ? '' : t.slice(sp + 1).trim()
    if (!rest || SEND_STATEMENTS.has(name.toLowerCase()) || !/^[\p{L}\p{N}]+$/u.test(name.replace(/[._]/g, ''))) return parts
    let args: Node[] = []
    try {
      const st = parseStatements('dispatch "x" to y with ' + rest)
      if (st.length === 1 && st[0][0] === 'cmd') args = st[0][2].slice(4).filter((p: Node) => !isWord(p, ','))
    } catch (e) { if (!(e instanceof XtError)) throw e }
    if (!args.length || args.some(p => p[0] !== 'e')) {
      if (rest.split(/\s+/).length !== 1 || rest.includes(',') || rest.includes('"')) return parts
      args = [['e', ['str', rest]]]
    }
    return [['e', ['str', name]], ['w', '#args'], ...args, ['w', '#end'], ...parts.slice(1)]
  }

  // open / close / write / read with `file X`: the file's name goes to the command, not its contents
  fileParts(w: string, parts: Node[]): Node[] {
    if (w === 'send') return this.sendParts(parts)
    if (!FILE_CMDS.has(w)) return parts
    const isFile = (s: any) => s === 'file' || s === 'binfile'
    const isCall = (p: Node) => p[0] === 'e' && p[1][0] === 'call' && isFile(p[1][1].toLowerCase()) && p[1][2].length === 1
    if (!parts.some(p => (p[0] === 'e' && p[1][0] === 'url') || isCall(p))) return parts
    return parts.map(p => {
      if (isCall(p)) p = ['e', ['url', p[1][1].toLowerCase(), p[1][2][0]]]
      if (p[0] === 'e' && p[1][0] === 'url' && isFile(p[1][1])) return ['e', ['bin', '&', ['str', '\0' + p[1][1] + ':'], p[1][2]]]
      if (p[0] === 'e' && (p[1][0] === 'var' || p[1][0] === 'const') && FILE_WORDS.has(p[1][1].toLowerCase())) return ['w', p[1][1].toLowerCase()]
      return p
    })
  }

  listExpr(): Node {
    const e = this.expr()
    if (!this.isOp(',')) return e
    const es = [e]
    while (this.acceptOp(',')) es.push(this.expr())
    return ['join', es]
  }

  dialog(kind: string): Node {
    let sub = '', icon = ''
    if (DIALOG_KINDS.has(this.lw())) {
      sub = this.next()[1].toLowerCase()
      if (sub === 'password') this.accept('clear')
    }
    if (DIALOG_ICONS.has(this.lw()) && this.peek(1)[0] !== 'nl' && this.peek(1)[0] !== 'eof') icon = this.next()[1].toLowerCase()
    let prompt: Node = ['str', ''], title: Node = ['str', '']
    if (!this.atEnd() && !this.isWord('with') && !this.isWord('titled')) prompt = this.expr()
    const extra: Node[] = []
    while (!this.atEnd()) {
      if (this.accept('with')) {
        if (['file', 'files', 'folder', 'folders', 'color', 'colour'].includes(sub)) this.accept('type', 'filter')
        if (kind === 'answer' && !sub) {
          extra.push(this.pAnd())
          while (this.accept('or')) extra.push(this.pAnd())
        } else extra.push(this.expr())
      } else if (this.accept('titled')) title = this.expr()
      else if (this.accept('as')) this.accept('sheet')
      else this.i++
    }
    return ['dialog', kind, sub, icon, prompt, extra, title]
  }

  acceptThen() {
    if (this.accept('then')) return
    let j = this.i
    while (this.t[j][0] === 'nl') j++
    if (j > this.i && this.low[j] === 'then') this.i = j + 1
  }

  ifRest(cond: Node): Node {
    if (this.peek()[0] === 'nl') {                    // block form
      const then = this.block(['else', 'end'])
      let els: Node[] = []
      if (this.accept('else')) {
        if (this.isWord('if')) {
          this.i++
          const c2 = this.expr()
          this.acceptThen()
          return ['if', cond, then, [this.ifRest(c2)]]
        }
        if (this.peek()[0] === 'nl') els = this.block(['end'])
        else return ['if', cond, then, [this.statementNoend()]]      // `else stmt` on one line ends the if
      }
      this.expect('end')
      this.expect('if')
      return ['if', cond, then, els]
    }
    const then = [this.statementNoend()]              // one-line form
    const save = this.i
    this.skipNl()
    if (this.accept('else')) {
      let els: Node[]
      if (this.peek()[0] === 'nl') { els = this.block(['end']); this.expect('end'); this.expect('if') }
      else els = [this.statementNoend()]
      return ['if', cond, then, els]
    }
    this.i = save
    return ['if', cond, then, []]
  }

  // ---- expressions (precedence, lowest first)
  expr(): Node { let l = this.pAnd(); while (this.accept('or')) l = ['bin', 'or', l, this.pAnd()]; return l }
  pAnd(): Node { let l = this.pBitor(); while (this.accept('and')) l = ['bin', 'and', l, this.pBitor()]; return l }
  pBitor(): Node { let l = this.pBitxor(); while (this.accept('bitor')) l = ['bin', 'bitor', l, this.pBitxor()]; return l }
  pBitxor(): Node { let l = this.pBitand(); while (this.accept('bitxor')) l = ['bin', 'bitxor', l, this.pBitand()]; return l }
  pBitand(): Node { let l = this.pEq(); while (this.accept('bitand')) l = ['bin', 'bitand', l, this.pEq()]; return l }

  // `is` followed by in / among / within / a / an (or not + one of them): a relation, not "equals"
  isRelation(): boolean {
    const o = this.isWord('not', 1) ? 2 : 1, w = this.lw(o)
    return w === 'in' || w === 'among' || w === 'within' || w === 'a' || w === 'an'
  }
  pEq(): Node {
    let l = this.pRel()
    for (;;) {
      if (this.acceptOp('=')) l = ['bin', '=', l, this.pRel()]
      else if (this.acceptOp('<>')) l = ['bin', '<>', l, this.pRel()]
      else if (this.isWord('is') && !this.isRelation()) {
        this.i++
        const op = this.accept('not') ? '<>' : '='
        l = ['bin', op, l, this.pRel()]
      } else return l
    }
  }
  pRel(): Node {
    let l = this.pCat()
    for (;;) {
      const [k, s] = this.peek()
      if (k === 'op' && (s === '<=' || s === '>=' || s === '<' || s === '>')) { this.i++; l = ['bin', s, l, this.pCat()] }
      else if (this.accept('contains')) l = ['bin', 'contains', l, this.pCat()]
      else if (this.isWord('begins') && this.isWord('with', 1)) { this.i += 2; l = ['bin', 'begins', l, this.pCat()] }
      else if (this.isWord('ends') && this.isWord('with', 1)) { this.i += 2; l = ['bin', 'ends', l, this.pCat()] }
      else if (this.isWord('is') && this.isRelation()) {
        this.i++
        const neg = !!this.accept('not'), w = this.next()[1].toLowerCase()
        let e: Node
        if (w === 'within') e = ['bin', 'within', l, this.pCat()]
        else if (w === 'in') e = ['bin', 'in', l, this.pCat()]
        else if (w === 'among') {
          this.accept('the')
          const which = this.accept('items', 'lines', 'words', 'chars') || (this.isWord('keys') ? 'lines' : 'items')
          this.accept('of')
          e = ['bin', which === 'items' ? 'among' : 'among_' + which, l, this.pCat()]
        } else e = ['isa', l, this.next()[1].toLowerCase()]
        l = neg ? ['un', 'not', e] : e
      } else return l
    }
  }
  pCat(): Node {
    let l = this.pAdd()
    for (;;) {
      if (this.acceptOp('&&')) l = ['bin', '&&', l, this.pAdd()]
      else if (this.acceptOp('&')) l = ['bin', '&', l, this.pAdd()]
      else return l
    }
  }
  pAdd(): Node {
    let l = this.pMul()
    for (;;) {
      if (this.acceptOp('+')) l = ['bin', '+', l, this.pMul()]
      else if (this.acceptOp('-')) l = ['bin', '-', l, this.pMul()]
      else return l
    }
  }
  pMul(): Node {
    let l = this.pUn()
    for (;;) {
      if (this.acceptOp('*')) l = ['bin', '*', l, this.pUn()]
      else if (this.acceptOp('/')) l = ['bin', '/', l, this.pUn()]
      else if (this.accept('div')) l = ['bin', 'div', l, this.pUn()]
      else if (this.accept('mod')) l = ['bin', 'mod', l, this.pUn()]
      else return l
    }
  }
  pUn(): Node {
    if (this.accept('not')) return ['un', 'not', this.pUn()]
    if (this.accept('bitnot')) return ['un', 'bitnot', this.pUn()]
    return this.pPow()
  }
  // the operand after "of": like pUn, but "^" stays outside
  pOf(): Node {
    if (this.accept('not')) return ['un', 'not', this.pOf()]
    if (this.accept('bitnot')) return ['un', 'bitnot', this.pOf()]
    const sign = this.isOp('-') || this.isOp('+') ? this.next()[1] : null
    const l = this.primary()
    return sign ? ['un', sign, l] : l
  }
  pPow(): Node {
    const sign = this.isOp('-') || this.isOp('+') ? this.next()[1] : null
    let l = this.primary()
    if (sign) l = ['un', sign, l]
    return this.acceptOp('^') ? ['bin', '^', l, this.pPow()] : l
  }

  startsExpr(o = 0): boolean {
    const [k, s] = this.peek(o)
    if (k === 'num' || k === 'str' || k === 'env') return true
    if (k === 'op') return s === '(' || s === '-' || s === '+'
    return k === 'id' && !NOT_EXPR.has(this.lw(o))
  }

  primary(): Node {
    const [k, s] = this.next()
    if (k === 'env') return ['call', '$env', [['str', s.slice(1)]]]
    if (k === 'num') return ['num', s]
    if (k === 'str') return ['str', s]
    if (k === 'op' && s === '(') {
      let e = this.expr()
      if (this.isOp(',')) {
        const es = [e]
        while (this.acceptOp(',')) es.push(this.expr())
        e = ['join', es]
      }
      this.expectOp(')')
      return e
    }
    if (k !== 'id') { this.i--; this.err('expected a value') }
    const w = s.toLowerCase(), nx = this.lw()
    if (w === 'the') return this.theForm()
    if (w === 'number' && nx === 'of') { this.i--; return this.theForm() }
    if (PROP_ADJ.has(w) && nx !== '' && this.isWord('of', 1)) {
      const name = w + ' ' + this.next()[1].toLowerCase()
      this.i++
      return ['propof', name, this.pOf(), null]
    }
    if ((w === 'url' || w === 'file' || w === 'binfile') && (this.peek()[0] === 'str' || (w === 'url' && this.isOp('('))
        || (nx !== '' && nx !== 'into' && nx !== 'is' && nx !== 'and'))) return ['url', w, this.primary()]
    if (w === 'there' && nx === 'is') {
      this.i++
      const neg = !!this.accept('not', 'no')
      this.accept('a', 'an')
      return ['exists', this.objRef(), neg]
    }
    if ((OBJTYPES.has(w) || (w === 'this' && OBJTYPES.has(nx))) && this.objFollows(w)) { this.i--; return this.objRef() }
    if (FN_OF.has(w) && nx === 'of') { this.i++; return ['call', w, [this.pOf()]] }
    if (nx === 'of' && !CHUNKS.has(w) && !ORDINALS.has(w) && !CONSTANTS.has(w) && !this.noProp && (this.objStarts(1) || KNOWN_PROPS.has(w))) {
      this.i++
      return ['propof', w, this.pOf(), null]
    }
    if (ORDINALS.has(w) && CHUNKS.has(nx)) {
      const o = ORDINALS.get(w)
      return this.chunkRest(CHUNKS.get(this.next()[1].toLowerCase())!, o ? ['num', String(o)] : ['ord', w], null)
    }
    if (CHUNKS.has(w) && this.startsExpr()) {
      const paren = this.isOp('('), d = paren ? 0 : 1
      this.noProp += d
      const a = this.pAdd()
      this.noProp -= d
      let b: Node | null = null
      if (this.accept('to')) { this.noProp += d; b = this.pAdd(); this.noProp -= d }
      return this.chunkRest(CHUNKS.get(w)!, a, b)
    }
    if (this.isOp('(')) {
      this.i++
      const args: Node[] = []
      if (!this.isOp(')')) {
        args.push(this.isOp(',') ? ['str', ''] : this.expr())
        while (this.acceptOp(',')) args.push(this.isOp(',') || this.isOp(')') ? ['str', ''] : this.expr())
      }
      this.expectOp(')')
      return ['call', s, args]
    }
    if (CONSTANTS.has(w)) return ['const', w]
    if ((w === 'msg' || w === 'message') && nx === 'box') { this.i++; return ['var', 'msg'] }
    if (this.isOp('[')) {
      const keys: Node[] = []
      while (this.acceptOp('[')) {
        keys.push(this.expr())
        while (this.acceptOp(',')) keys.push(['str', ','], this.expr())
        this.expectOp(']')
      }
      return ['idx', s, keys]
    }
    return ['var', s]
  }

  chunkRest(kind: string, a: Node, b: Node | null): Node {
    if (!this.accept('of')) {                         // "of" may be left out: item 2 "p,q", line N field "F"
      const k = this.peek()[0], k1 = this.peek(1)
      if (!(this.isWord('the') || (k === 'id' && this.isWord('of', 1)) || k === 'str' || this.isOp('(')
          || (k === 'id' && k1[0] === 'op' && k1[1] === '(')
          || (this.objStarts() && (k1[0] === 'str' || k1[0] === 'num' || k1[0] === 'id')))) this.err('expected "of"')
    }
    return ['chunk', kind, a, b, this.pOf()]
  }
  objFollows(w: string): boolean {
    if (w === 'this') return true
    const [k, s] = this.peek(), l = this.lw()
    return k === 'num' || k === 'str' || (k === 'op' && s === '(')
      || (k === 'id' && !PREPS.has(l) && l !== 'then' && l !== 'else' && l !== 'is' && l !== 'mod' && l !== 'div')
  }
  objNoOf(o = 0): boolean {
    const k = this.peek(o + 1)[0]
    return OBJTYPES.has(this.lw(o)) && (k === 'str' || k === 'num')
  }
  objStarts(o = 0): boolean {
    const w = this.lw(o)
    return OBJTYPES.has(w) || w === 'me' || (w === 'this' && OBJTYPES.has(this.lw(o + 1)))
  }
  objRef(): Node {
    const w = this.next()[1].toLowerCase()
    let typ = w, ref: Node, parent: Node | null = null
    if (w === 'this') { typ = this.next()[1].toLowerCase(); ref = ['this'] }
    else {
      this.noProp++
      try { ref = this.accept('id') ? ['id', this.primary()] : this.primary() } finally { this.noProp-- }
    }
    if (typ === 'window' || typ === 'wd') typ = 'stack'
    if (this.isWord('of')) {
      const k = this.peek(1)[0], w1 = this.lw(1)
      if (w1 === 'this' || OBJTYPES.has(w1)) { this.i++; parent = this.objRef() }
      else if ((k === 'id' || k === 'str') && w1 !== 'the' && !CHUNKS.has(this.peek(1)[1].toLowerCase()) && !ORDINALS.has(this.peek(1)[1].toLowerCase())) {
        this.i++
        parent = ['expr', this.primary()]
      }
    }
    return ['obj', typ, ref, parent]
  }

  theForm(): Node {
    while (this.isWord('the')) this.i++
    const [k, s] = this.peek()
    if (k === 'str') { this.i++; return ['str', s] }
    const w = this.lw(), w1 = this.lw(1)
    if (OBJTYPES.has(w) && w !== 'menu' && w !== 'window' && w !== 'wd') {
      this.i++
      const yes = this.objFollows(w)
      this.i--
      if (yes) return this.objRef()
    }
    if (w === 'current' && OBJTYPES.has(w1)) { this.i++; return ['obj', this.next()[1].toLowerCase(), ['this'], null] }
    if (PROP_ADJ.has(w) && w1 !== '' && w1 !== 'of' && !this.isWord('of', 2)) { this.i += 2; return ['prop', w + ' ' + w1] }
    if (w === 'number' && w1 === 'of') {
      this.i += 2
      const ck = this.peek()[1].toLowerCase()
      if (!(CHUNKS.has(ck) || ck === 'elements' || ck === 'keys' || OBJPLURAL.has(ck))) return ['propof', 'number', this.pOf(), null]
      this.i++
      if (CHUNKS.has(ck)) { this.expectIn(); return ['count', CHUNKS.get(ck), this.pOf()] }
      if (ck === 'elements' || ck === 'keys') { this.expectIn(); return ['call', 'the number of elements', [this.pOf()]] }
      if (!(this.isWord('in') || this.isWord('of'))) return ['countobj', ck, ['str', '']]
      this.expectIn()
      return ['countobj', ck, this.pOf()]
    }
    if (ORDINALS.has(w) && OBJTYPES.has(w1)) { this.i++; return ['obj', this.next()[1].toLowerCase(), ['ord', w], null] }
    if (ORDINALS.has(w) && CHUNKS.has(w1)) {
      this.i++
      const o = ORDINALS.get(w)
      return this.chunkRest(CHUNKS.get(this.next()[1].toLowerCase())!, o ? ['num', String(o)] : ['ord', w], null)
    }
    let j = 0
    while (PROP_ADJ.has(this.lw(j)) && this.lw(j + 1) !== '') j++
    if (this.lw(j) !== '' && !this.isWord('of', j)) j++
    else j = 0
    if (j && this.isWord('of', j)) {
      const ws: string[] = []
      for (let n = 0; n < j; n++) ws.push(this.lw(n))
      this.i += j + 1
      this.accept('of')
      const name = ws.join(' ')
      return name === 'value' ? ['call', 'value', [this.pOf()]] : ['propof', name, this.pOf(), null]
    }
    if (w !== '' && this.objNoOf(1)) { this.i++; return ['propof', w, this.pOf(), null] }
    this.i++
    if (this.acceptOp('[')) {
      const key = this.expr()
      this.expectOp(']')
      return this.accept('of') ? ['propof', w, this.pOf(), key] : ['propkey', w, key]
    }
    return ['prop', w]
  }
  expectIn() { if (!this.accept('in', 'of')) this.err('expected in/of') }
}

const STATEMENTS: Record<string, (this: Parser) => Node> = Object.assign(Object.create(null), {
  put() {
    const e = this.listExpr()
    const w = this.accept('into') || this.accept('after') || this.accept('before')
    if (!w) return ['print', e]
    if (this.isWord('of') && this.peek(1)[0] !== 'nl' && this.peek(1)[0] !== 'eof') this.i++     // LiveCode skips a stray `of`
    return ['put', e, w, this.varTarget(this.expr())]
  },
  get() { return ['put', this.expr(), 'into', ['var', 'it']] },
  add() { const e = this.expr(); this.expect('to'); return ['arith', 'add', e, this.varTarget(this.expr())] },
  subtract() { const e = this.expr(); this.expect('from'); return ['arith', 'subtract', e, this.varTarget(this.expr())] },
  multiply() { const t = this.varTarget(this.expr(), TARGET_MULDIV); this.expect('by'); return ['arith', 'multiply', this.expr(), t] },
  divide() { const t = this.varTarget(this.expr(), TARGET_MULDIV); this.expect('by'); return ['arith', 'divide', this.expr(), t] },
  create() {
    const start = this.i, invisible = !!this.accept('invisible')
    const typ = CREATE_TYPES.get(this.lw())
    if (typ === undefined && this.isWord('folder') && !invisible) { this.i++; return ['cmd', 'create', [['w', 'folder'], ['e', this.expr()]]] }
    if (typ === undefined) { this.i = start; return ['cmd', 'create', this.cmdParts()] }
    this.i++
    let name: Node | null = null, group: Node | null = null
    if (!this.atEnd() && !this.isWord('in')) name = this.pUn()
    if (this.accept('in')) group = this.pUn()
    return ['create', typ, invisible, name, group]
  },
  group() {
    const parts: Node[] = []
    if (!this.atEnd() && !this.isWord('else')) {
      parts.push(['e', this.pUn()])
      while (this.accept('and')) parts.push(['e', this.pUn()])
    }
    return ['cmd', 'group', parts]
  },
  save() {
    const parts: Node[] = [['e', this.pUn()]]
    if (this.accept('as')) parts.push(['w', 'as'], ['e', this.expr()])
    return ['cmd', 'save', parts]
  },
  convert() {
    const parts: Node[] = [['e', this.expr()]]
    const upTo = (stop: string) => {
      const ws: string[] = []
      while (!this.atEnd() && !this.isWord(stop)) ws.push(this.next()[1])
      return ['w', ws.join(' ')]
    }
    if (this.accept('from')) parts.push(['w', 'from'], upTo('to'))
    if (this.accept('to')) parts.push(['w', 'to'], upTo('else'))
    return ['cmd', 'convert', parts]
  },
  delete() {
    if (this.accept('variable', 'local', 'global')) return ['delete', this.varTarget(this.expr(), LOCAL, 78)]
    let t = this.expr()
    if (t[0] === 'call' && ['file', 'binfile'].includes(t[1].toLowerCase()) && t[2].length === 1) t = ['url', t[1].toLowerCase(), t[2][0]]
    return t[0] === 'var' ? ['cmd', 'delete', [['e', t]]] : ['delete', t]
  },
  replace() {
    const a = this.expr()
    this.expect('with')
    const b = this.expr()
    this.expect('in')
    return ['replace', a, b, this.expr()]
  },
  set() {
    this.accept('the')
    const ws: string[] = []
    while (this.lw() !== '' && !this.isWord('of') && !this.isWord('to') && ws.length < 3 && !(ws.length && this.objNoOf())) ws.push(this.next()[1].toLowerCase())
    if (!ws.length) this.err('expected a property name')
    let key: Node | null = null, obj: Node | null = null
    if (this.acceptOp('[')) { key = this.expr(); this.expectOp(']') }
    if (this.accept('of')) { this.accept('of'); obj = this.pUn() }
    else if (this.objNoOf()) obj = this.pUn()
    this.expect('to')
    return ['setprop', ws.join(' '), obj, key, this.listExpr()]
  },
  answer() { return this.dialog('answer') },
  ask() { return this.dialog('ask') },
  return() {
    if (this.atEnd()) return ['return', ['str', '']]
    const e = this.listExpr()
    if (this.accept('into')) this.expr()              // return 5 into q: LiveCode returns 5
    return ['return', e]
  },
  global() {
    const names = [this.varName(this.next()[1], 148, DECLARE)]
    while (this.acceptOp(',')) names.push(this.varName(this.next()[1], 148, DECLARE))
    return ['global', names]
  },
  local() {
    const names: string[] = [], inits: (Node | null)[] = []
    do {
      names.push(this.varName(this.next()[1], null, LOCAL))
      inits.push(this.acceptOp('=') ? this.expr() : null)
    } while (this.acceptOp(','))
    return ['local', names, inits]
  },
  constant() {
    const one = () => {
      const name = this.varName(this.next()[1], 219, DECLARE)
      this.expectOp('=')
      return ['constant', name, this.expr()]
    }
    const st = one()
    this.moreConsts = []
    while (this.acceptOp(',')) this.moreConsts.push(one())
    return st
  },
  exit() { const w = this.next()[1].toLowerCase(); if (w === 'to') this.next(); return ['exit', w] },
  next() { this.expect('repeat'); return ['next'] },
  pass() { return ['pass', this.next()[1]] },
  break() { return ['break'] },
  throw() { return ['throw', this.expr()] },
  sort() {
    let kind = 'line'
    if (CHUNKS.has(this.lw())) { kind = CHUNKS.get(this.next()[1].toLowerCase())!; this.accept('of') }
    const target = this.expr()
    let desc = false, mode = 'text', by: Node | null = null
    for (;;) {
      if (this.accept('descending')) desc = true
      else if (this.accept('ascending')) desc = false
      else if (this.accept('numeric')) mode = 'numeric'
      else if (this.accept('text', 'international')) mode = 'text'
      else if (this.accept('by')) by = this.expr()
      else break
    }
    return ['sort', kind, target, desc, mode, by]
  },
  if() { const c = this.expr(); this.acceptThen(); return this.ifRest(c) },
  repeat() {
    let kind = 'forever', params: any = null
    const times = () => { kind = 'times'; params = this.expr(); this.accept('times') }
    if (this.accept('forever') || this.peek()[0] === 'nl') { /* no end test */ }
    else if (this.accept('while')) { kind = 'while'; params = this.expr() }
    else if (this.accept('until')) { kind = 'until'; params = this.expr() }
    else if (this.accept('with')) {
      const v = this.varName(this.next()[1], 330, REPEAT)
      this.expectOp('=')
      const a = this.expr(), down = !!this.accept('down')
      this.expect('to')
      const b = this.expr()
      kind = 'with'
      params = [v, a, b, this.accept('step') ? this.expr() : null, down]
    } else if (this.accept('for')) {
      if (this.accept('each')) {
        const ck = this.next()[1].toLowerCase(), v = this.varName(this.next()[1], 330, REPEAT)
        this.expect('in')
        kind = 'each'
        params = [ck, v, this.expr()]
      } else times()
    } else times()
    const body = this.block(['end'])
    this.expect('end')
    this.expect('repeat')
    return ['repeat', kind, params, body]
  },
  switch() {
    const subject = this.peek()[0] === 'nl' ? null : this.expr()
    this.skipNl()
    const cases: Node[] = [], stops = ['case', 'default', 'end']
    let def: Node[] | null = null, dpos = 0
    while (this.isWord('case') || this.isWord('default')) {
      if (this.accept('case')) {
        const vals = [this.expr()]
        while (this.acceptOp(',')) vals.push(this.expr())
        cases.push([vals, this.block(stops)])
      } else { this.i++; dpos = cases.length; def = this.block(stops) }
    }
    this.expect('end')
    this.expect('switch')
    return ['switch', subject, cases, def, dpos]
  },
  try() {
    const body = this.block(['catch', 'finally', 'end'])
    let v: string | null = null, c: Node[] = [], f: Node[] = []
    if (this.accept('catch')) { v = this.next()[1]; c = this.block(['finally', 'end']) }
    if (this.accept('finally')) f = this.block(['end'])
    this.expect('end')
    this.expect('try')
    return ['try', body, v, c, f]
  },
} as Record<string, (this: Parser) => Node>)

export const parseScript = (text: string) => new Parser(text).script()

// `do` and value() hand the same short texts over and over: each is parsed once
const PARSED = new Map<string, Node>()
function remember(key: string, make: () => Node): Node {
  let r = PARSED.get(key)
  if (r === undefined) {
    r = make()
    if (PARSED.size > 4000) PARSED.clear()
    PARSED.set(key, r)
  }
  return r
}
export const parseExpr = (text: string): Node => remember('e' + text, () => {
  const p = new Parser(text), e = p.expr()
  if (!p.atEnd()) p.err('extra words after the expression')
  return e
})
export const parseStatements = (text: string): Node[] => remember('s' + text, () => new Parser(text).block([]))
