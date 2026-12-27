import type { Fill, SceneNode } from '@open-pencil/scene-graph'
import { colorToFill } from '@open-pencil/scene-graph/color'
import type { Color, Vector } from '@open-pencil/scene-graph/primitives'

import { parseColour } from './language/colors.ts'
import { N, T, XtError } from './language/values.ts'

/** A layer as a script measures it: from its top frame's corner. */
export interface LayerBox {
  readonly node: SceneNode
  /** Where the layer's parent starts. */
  readonly origin: Vector
}

type Changes = Partial<SceneNode>

const list = (...values: number[]) => values.map((value) => T(value)).join(',')
const left = ({ node, origin }: LayerBox) => origin.x + node.x
const top = ({ node, origin }: LayerBox) => origin.y + node.y
const right = (box: LayerBox) => left(box) + box.node.width
const bottom = (box: LayerBox) => top(box) + box.node.height

function numbers(value: string, count: number): number[] {
  const parts = value.split(',')
  if (parts.length !== count) throw new XtError(`set: "${value}" is not ${count} numbers`)
  return parts.map((part) => N(part))
}

/** The layer moved so that the point `across` and `down` its size (0 to 1) is at `value`. */
function placed({ node, origin }: LayerBox, value: string, across: number, down: number): Changes {
  const [x = 0, y = 0] = numbers(value, 2)
  return { x: x - node.width * across - origin.x, y: y - node.height * down - origin.y }
}

function colorText(paint: { color: Color; visible: boolean } | undefined): string {
  if (!paint?.visible) return ''
  const { r, g, b } = paint.color
  return [r, g, b].map((channel) => Math.round(channel * 255)).join(',')
}

function solidPaint(value: string): Fill[] {
  if (!value.trim()) return []
  const rgb = parseColour(value)
  if (!rgb) throw new XtError(`set: "${value}" is not a color`)
  const [r = 0, g = 0, b = 0] = rgb
  return [colorToFill({ r: r / 255, g: g / 255, b: b / 255, a: 1 })]
}

function strokeColor(node: SceneNode, value: string): Changes {
  const paint = solidPaint(value).at(0)
  if (!paint) return { strokes: [] }
  const { color, opacity } = paint
  const strokes = node.strokes.length
    ? node.strokes.map((stroke) => ({ ...stroke, color, opacity }))
    : [{ ...paint, weight: 1, align: 'INSIDE' as const }]
  return { strokes }
}

function textChange(node: SceneNode, value: string): Changes {
  if (node.type !== 'TEXT') throw new XtError(`${node.name} is not a text layer`)
  return { text: value, styleRuns: [] }
}

function rectChange({ origin }: LayerBox, value: string): Changes {
  const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = numbers(value, 4)
  return { x: x1 - origin.x, y: y1 - origin.y, width: x2 - x1, height: y2 - y1 }
}

// xTalk resizes an object around its middle.
function widthChange({ node }: LayerBox, value: string): Changes {
  const width = Math.max(0, N(value))
  return { width, x: node.x + (node.width - width) / 2 }
}

function heightChange({ node }: LayerBox, value: string): Changes {
  const height = Math.max(0, N(value))
  return { height, y: node.y + (node.height - height) / 2 }
}

interface Property {
  get: (box: LayerBox) => string
  /** Left out for a property a script can only read. */
  set?: (box: LayerBox, value: string) => Changes
}

const PROPERTIES = new Map<string, Property>(
  Object.entries({
    loc: {
      get: (box) => list(left(box) + box.node.width / 2, top(box) + box.node.height / 2),
      set: (box, value) => placed(box, value, 0.5, 0.5)
    },
    left: {
      get: (box) => T(left(box)),
      set: ({ origin }, value) => ({ x: N(value) - origin.x })
    },
    top: {
      get: (box) => T(top(box)),
      set: ({ origin }, value) => ({ y: N(value) - origin.y })
    },
    right: {
      get: (box) => T(right(box)),
      set: ({ node, origin }, value) => ({ x: N(value) - node.width - origin.x })
    },
    bottom: {
      get: (box) => T(bottom(box)),
      set: ({ node, origin }, value) => ({ y: N(value) - node.height - origin.y })
    },
    topleft: {
      get: (box) => list(left(box), top(box)),
      set: (box, value) => placed(box, value, 0, 0)
    },
    topright: {
      get: (box) => list(right(box), top(box)),
      set: (box, value) => placed(box, value, 1, 0)
    },
    bottomleft: {
      get: (box) => list(left(box), bottom(box)),
      set: (box, value) => placed(box, value, 0, 1)
    },
    bottomright: {
      get: (box) => list(right(box), bottom(box)),
      set: (box, value) => placed(box, value, 1, 1)
    },
    rect: {
      get: (box) => list(left(box), top(box), right(box), bottom(box)),
      set: rectChange
    },
    width: { get: ({ node }) => T(node.width), set: widthChange },
    height: { get: ({ node }) => T(node.height), set: heightChange },
    visible: {
      get: ({ node }) => String(node.visible),
      set: (_box, value) => ({ visible: value.trim().toLowerCase() === 'true' })
    },
    text: { get: ({ node }) => node.text, set: ({ node }, value) => textChange(node, value) },
    name: { get: ({ node }) => node.name },
    id: { get: ({ node }) => node.id },
    angle: {
      get: ({ node }) => T(node.rotation),
      set: (_box, value) => ({ rotation: N(value) })
    },
    blendlevel: {
      get: ({ node }) => T(Math.round((1 - node.opacity) * 100)),
      set: (_box, value) => ({ opacity: Math.min(1, Math.max(0, 1 - N(value) / 100)) })
    },
    backgroundcolor: {
      get: ({ node }) => colorText(node.fills[0]),
      set: (_box, value) => ({ fills: solidPaint(value) })
    },
    foregroundcolor: {
      get: ({ node }) => colorText(node.type === 'TEXT' ? node.fills[0] : node.strokes[0]),
      set: ({ node }, value) =>
        node.type === 'TEXT' ? { fills: solidPaint(value) } : strokeColor(node, value)
    },
    bordercolor: {
      get: ({ node }) => colorText(node.strokes[0]),
      set: ({ node }, value) => strokeColor(node, value)
    },
    linesize: {
      get: ({ node }) => T(node.strokes[0]?.weight ?? 0),
      set: ({ node }, value) => ({
        strokes: node.strokes.map((stroke) => ({ ...stroke, weight: N(value) }))
      })
    }
  } satisfies Record<string, Property>)
)

const SYNONYMS = new Map([
  ['location', 'loc'],
  ['rectangle', 'rect'],
  ['short name', 'name'],
  ['short id', 'id'],
  ['backcolor', 'backgroundcolor'],
  ['forecolor', 'foregroundcolor']
])

function property(name: string): Property {
  const key = name.toLowerCase()
  const found = PROPERTIES.get(SYNONYMS.get(key) ?? key)
  if (!found) throw new XtError(`the ${name} of a layer is not supported yet`)
  return found
}

/** A property of a layer as xTalk text. */
export const readProperty = (box: LayerBox, name: string): string => property(name).get(box)

/** What setting a property changes on the layer. */
export function propertyChanges(box: LayerBox, name: string, value: string): Changes {
  const { set } = property(name)
  if (!set) throw new XtError(`the ${name} of a layer can't be set`)
  return set(box, value)
}
