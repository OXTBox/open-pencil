// Colours as xTalk writes them: r,g,b / #RRGGBB / #RGB / a name. From xtalk_py/xtalk/stack/styled.py.
const COLOR_NAMES: Record<string, number[]> = {
  white: [255, 255, 255], black: [0, 0, 0], red: [255, 0, 0], green: [0, 255, 0], blue: [0, 0, 255], yellow: [255, 255, 0],
  gray: [190, 190, 190], grey: [190, 190, 190], darkgray: [169, 169, 169], darkgrey: [169, 169, 169], lightgray: [211, 211,
  211], lightgrey: [211, 211, 211], orange: [255, 165, 0], cyan: [0, 255, 255], magenta: [255, 0, 255], purple: [160, 32,
  240], brown: [165, 42, 42], pink: [255, 192, 203], navy: [0, 0, 128], maroon: [176, 48, 96], olive: [128, 128, 0], teal:
  [0, 128, 128], silver: [192, 192, 192], gold: [255, 215, 0], violet: [238, 130, 238], darkgreen: [0, 100, 0], darkblue:
  [0, 0, 139], darkred: [139, 0, 0], lime: [0, 255, 0] }

export function parseColour(v: any): number[] | null {
  let t = String(v ?? '').trim().toLowerCase()
  if (!t) return null
  if (/^#[^]{3}$/.test(t)) t = '#' + [...t.slice(1)].map(c => c + c).join('')
  if (t[0] === '#' && t.length === 7) return /^#[0-9a-f]{6}$/.test(t) ? [1, 3, 5].map(i => parseInt(t.slice(i, i + 2), 16)) : null
  if (t.includes(',')) {
    const p = t.split(',').slice(0, 3).map(x => x.trim() === '' ? NaN : Math.trunc(Number(x)))
    return p.length === 3 && p.every(x => x === x) ? p : null
  }
  const n = t.replace(/ /g, '')
  return Object.hasOwn(COLOR_NAMES, n) ? COLOR_NAMES[n] : null
}
