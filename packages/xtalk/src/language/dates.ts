// The date, the time and `convert`, in the forms LiveCode 9.6.3 gives them on a US-English Windows (measured; see
// xtalk_py/xtalk/interp.py).
import { XtError, isNumericText, parseNum } from './values.ts'

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const FORMS: Record<string, string> = { 'date': 'short date', 'short date': 'short date', 'long date': 'long date',
  'abbreviated date': 'abbr date', 'abbrev date': 'abbr date', 'abbr date': 'abbr date', 'time': 'short time', 'short time': 'short time',
  'abbreviated time': 'short time', 'abbrev time': 'short time', 'abbr time': 'short time', 'long time': 'long time', 'internet date': 'internet date',
  'english date': 'short date', 'short english date': 'short date', 'long english date': 'long date', 'abbreviated english date': 'abbr date',
  'system date': 'system short date', 'short system date': 'system short date', 'abbr system date': 'abbr date', 'abbrev system date': 'abbr date',
  'long system date': 'long date', 'abbreviated system date': 'abbr date', 'english time': 'short time', 'long english time': 'long time',
  'system time': 'short time', 'long system time': 'long time' }
const p2 = (n: number) => String(n).padStart(2, '0')

function form(f: string, t: Date): string {
  const h12 = t.getHours() % 12 || 12, ap = t.getHours() < 12 ? 'AM' : 'PM', d = t.getDate(), y = t.getFullYear(), day = DAYS[t.getDay()], mon = MONTHS[t.getMonth()]
  switch (f) {
    case 'short date': return `${t.getMonth() + 1}/${d}/${p2(y % 100)}`
    case 'system short date': return `${t.getMonth() + 1}/${d}/${y}`
    case 'long date': return `${day}, ${mon} ${d}, ${y}`
    case 'abbr date': return `${day.slice(0, 3)}, ${mon.slice(0, 3)} ${d}, ${y}`
    case 'short time': return `${h12}:${p2(t.getMinutes())} ${ap}`
    case 'long time': return `${h12}:${p2(t.getMinutes())}:${p2(t.getSeconds())} ${ap}`
  }
  const z = -t.getTimezoneOffset(), a = Math.abs(z)
  return `${day.slice(0, 3)}, ${d} ${mon.slice(0, 3)} ${y} ${p2(t.getHours())}:${p2(t.getMinutes())}:${p2(t.getSeconds())} ${z < 0 ? '-' : '+'}${p2(Math.floor(a / 60))}${p2(a % 60)}`
}
// the date / the time in one of its forms, or null for any other name
export const dateTime = (n: string, now: Date): string | null => Object.hasOwn(FORMS, n) ? form(FORMS[n], now) : null

const month = (s: string) => { const i = MONTHS.findIndex(m => m.toLowerCase() === s.toLowerCase() || m.slice(0, 3).toLowerCase() === s.toLowerCase()); return i < 0 ? NaN : i }
type YMD = [number, number, number]
function readDate(s: string): YMD | null {
  let m = /^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{1,2})$/.exec(s)
  let r: YMD | null = null
  if (m) { const y = Number(m[3]); r = [m[3].length < 3 ? y + (y >= 69 ? 1900 : 2000) : y, Number(m[1]) - 1, Number(m[2])] }
  else if ((m = /^([a-z]+), ([a-z]+) (\d{1,2}), (\d{4})$/i.exec(s)) && DAYS.some(d => [d.toLowerCase(), d.slice(0, 3).toLowerCase()].includes(m![1].toLowerCase()))) r = [Number(m[4]), month(m[2]), Number(m[3])]
  if (!r) return null
  const d = new Date(r[0], r[1], r[2])
  return d.getMonth() === r[1] && d.getDate() === r[2] ? r : null
}
function readTime(s: string): YMD | null {
  const m = /^(\d{1,2}):(\d{1,2})(?::(\d{1,2}))? (am|pm)$/i.exec(s)
  if (!m) return null
  const h = Number(m[1]), mi = Number(m[2]), sec = Number(m[3] || 0)
  return h < 1 || h > 12 || mi > 59 || sec > 61 ? null : [h % 12 + (m[4].toLowerCase() === 'pm' ? 12 : 0), mi, sec]
}
function read(v: string, now: Date): Date | null {
  if (isNumericText(v)) return new Date(Math.floor(parseNum(v)) * 1000)
  const items = v.split(',')
  if (items.length === 7 && items.every(x => isNumericText(x.trim()))) {
    const [y, mo, d, h, mi, s] = items.map(x => Math.trunc(parseNum(x)))
    return new Date(y, mo - 1, d, h, mi, s)
  }
  const net = /^[a-z]{3}, (\d{1,2}) ([a-z]{3}) (\d{4}) (\d\d):(\d\d):(\d\d) ([+-])(\d\d):?(\d\d)$/i.exec(v)
  if (net) return new Date(Date.UTC(+net[3], month(net[2]), +net[1], +net[4], +net[5], +net[6]) - (net[7] === '-' ? -1 : 1) * (+net[8] * 60 + +net[9]) * 60000)
  const d = readDate(v)
  if (d) return new Date(...d)
  const t = readTime(v)
  if (t) return new Date(now.getFullYear(), now.getMonth(), now.getDate(), ...t)
  const ws = v.split(' ')
  if (ws.length > 2) {
    const d2 = readDate(ws.slice(0, -2).join(' ')), t2 = readTime(ws.slice(-2).join(' '))
    if (d2 && t2) return new Date(...d2, ...t2)
  }
  return null
}
// convert x to dateItems / seconds / long date / short date and long time ...: [new text, ''] or [null, 'invalid date']
export function convertDate(text: string, target: string, now: Date): [string | null, string] {
  const t = read(text.trim(), now)
  if (t === null || isNaN(t.getTime())) return [null, 'invalid date']
  return [target.trim().toLowerCase().split(/\s+and\s+/).map(f => {
    f = f.replace(/\s+/g, ' ')
    if (f === 'dateitems') return [t.getFullYear(), t.getMonth() + 1, t.getDate(), t.getHours(), t.getMinutes(), t.getSeconds(), t.getDay() + 1].join(',')
    if (f === 'seconds') return String(Math.floor(t.getTime() / 1000))
    if (Object.hasOwn(FORMS, f)) return form(FORMS[f], t)
    throw new XtError('convert: unknown format ' + f)
  }).join(' '), '']
}
