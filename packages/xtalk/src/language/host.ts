// The host: what objects, files and dialogs are. This one is a plain list in memory, so that scripts run with no window;
// the stack layer has the real one with the same methods.
import { XtError, T } from './values.ts'

const norm = (d: string) => d.trim().toLowerCase().replace(/\s+/g, ' ')

export class Host {
  objs = new Map<string, Map<string, any>>()
  files = new Map<string, string>()
  log: any[] = []
  platform = 'Linux'
  keep = false                                       // the last command leaves the result as it was
  lastSort: any = null
  current(typ: string): string { return ['card', 'stack', 'background'].includes(typ) ? `${typ} "main"` : `${typ} "this"` }
  windowPos(): [number, number] { return [0, 0] }
  exists(desc: string): boolean { return this.objs.has(norm(desc)) }
  get_prop(desc: string, prop: string, key: string | null = null): any { return this.objs.get(norm(desc))?.get(key === null ? prop : `${prop}[${key}]`) ?? '' }
  set_prop(desc: string, prop: string, value: any, key: string | null = null): any {
    const d = norm(desc)
    let o = this.objs.get(d)
    if (!o) this.objs.set(d, o = new Map())
    o.set(key === null ? prop : `${prop}[${key}]`, value)
  }
  select(desc: string | null, mode: string, _s: number, _e: number) { this.log.push(['select', [['e', desc || ''], ['w', mode]]]) }
  create(_typ: string, _name: string, _invisible: boolean, _group: string | null): string { throw new XtError("can't find handler create") }
  delete_obj(_desc: string) { throw new XtError("delete: can't delete that") }
  dialog(kind: string, sub: string, _icon: string, prompt: string, extra: string[], _title: string): [string, string] {
    this.log.push([kind, [['e', prompt]]])
    if (kind === 'answer' && !sub) return [extra.length ? extra[extra.length - 1] : 'OK', '']
    if (kind === 'ask' && sub !== 'file') return [extra[0] ?? '', '']
    return ['', 'cancel']
  }
  shell(_c: string): string { throw new XtError("expression: can't find function shell") }
  within(_d: string, _p: string): string { throw new XtError("expression: can't find function within") }
  control_at_loc(_p: string): string { return '' }
  measure_text(_s: string, _o: string, _m: string): any { return '' }
  list_dir(_kind: string, _path: string | null): string { return '' }
  special_folder(_name: string): string { return '' }
  count(kind: string, parent: string): number {
    const pre = kind.replace(/s+$/, '') + ' '
    let n = 0
    for (const d of this.objs.keys()) if (d.startsWith(pre) && (!parent || d.endsWith(norm(parent)))) n++
    return n
  }
  command(name: string, parts: any[], _ctx?: any): any { this.log.push([name, parts]); return '' }
  path(ref: string): string { return ref.replace(/^file:/i, '') }
  read_url(_kind: string, ref: string): string { return this.files.get(this.path(ref)) ?? '' }
  write_url(_kind: string, ref: string, text: string): any { this.files.set(this.path(ref), T(text)) }
  delete_file(path: string) { this.files.delete(path) }
}
