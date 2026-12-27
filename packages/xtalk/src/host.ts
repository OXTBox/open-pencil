import type { SceneGraph, SceneNode } from '@open-pencil/scene-graph'
import type { Vector } from '@open-pencil/scene-graph/primitives'

import { Host } from './language/host.ts'
import { T, XtError } from './language/values.ts'
import { propertyChanges, readProperty } from './properties.ts'

/** The page scripts play on. */
export interface ScriptStage {
  readonly graph: SceneGraph
  readonly pageId: string
  /** Changes a layer for as long as play lasts. */
  update(id: string, changes: Partial<SceneNode>): void
}

const CARD_TYPES = new Set(['card', 'cd', 'stack', 'background', 'bg', 'bkgnd'])
const TEXT_TYPES = new Set(['field', 'fld'])
/** A type, then an id, a quoted name, or a bare name; what follows `of` is where it is, and is not needed. */
const DESCRIPTION = /^(\w+)\s+(?:id\s+"?([^"\s]+)"?|"([^"]*)"|(\S+))(?:\s+of\s.*)?$/is

/** Finds the page's layers by name, once for a whole play. */
export class LayerIndex {
  private readonly byName = new Map<string, SceneNode[]>()

  constructor(readonly stage: ScriptStage) {
    for (const { node } of stage.graph.flattenTree(stage.pageId)) {
      const name = node.name.toLowerCase()
      const same = this.byName.get(name)
      if (same) same.push(node)
      else this.byName.set(name, [node])
    }
  }

  /** The layer directly on the page that holds a layer, itself included; null for the page. */
  topFrame(id: string): SceneNode | null {
    let node = this.stage.graph.getNode(id)
    while (node && node.parentId !== this.stage.pageId) {
      node = node.parentId ? this.stage.graph.getNode(node.parentId) : undefined
    }
    return node ?? null
  }

  named(type: string, name: string, card: SceneNode | null): SceneNode | null {
    const found = this.byName.get(name.toLowerCase()) ?? []
    const rank = (node: SceneNode) =>
      (card && this.topFrame(node.id) === card ? 2 : 0) +
      ((node.type === 'TEXT') === TEXT_TYPES.has(type) ? 1 : 0)
    let best: SceneNode | null = null
    for (const node of found) if (!best || rank(node) > rank(best)) best = node
    return best
  }
}

/** What one layer's script sees: the page's layers as xTalk objects. */
export class LayerHost extends Host {
  constructor(
    private readonly index: LayerIndex,
    private readonly ownerId: string
  ) {
    super()
  }

  private get card(): SceneNode | null {
    return this.index.topFrame(this.ownerId)
  }

  /** `this card`: the top frame the script is in, or the page. */
  override current(): string {
    return this.describe(this.card?.id ?? this.index.stage.pageId)
  }

  describe(id: string): string {
    return `graphic id "${id}"`
  }

  private find(description: string): SceneNode | null {
    const match = DESCRIPTION.exec(description.trim())
    if (!match) return null
    const kind = match.at(1)?.toLowerCase() ?? ''
    const id = match.at(2)
    const { graph, pageId } = this.index.stage
    if (id) return graph.getNode(id) ?? null
    const name = match.at(3) ?? match.at(4) ?? ''
    if (CARD_TYPES.has(kind) && name.toLowerCase() === 'this') {
      return this.card ?? graph.getNode(pageId) ?? null
    }
    return this.index.named(kind, name, this.card)
  }

  private layer(description: string): SceneNode {
    const node = this.find(description)
    if (!node) throw new XtError(`can't find ${description || 'that layer'}`)
    return node
  }

  /** Where a layer's parent starts, measured from its top frame's corner. */
  private origin(node: SceneNode): Vector {
    const { graph, pageId } = this.index.stage
    const at = { x: 0, y: 0 }
    let parent = node.parentId ? graph.getNode(node.parentId) : undefined
    while (parent && parent.id !== pageId && parent.parentId !== pageId) {
      at.x += parent.x
      at.y += parent.y
      parent = parent.parentId ? graph.getNode(parent.parentId) : undefined
    }
    return at
  }

  override exists(description: string): boolean {
    return this.find(description) !== null
  }

  override get_prop(description: string, property: string): string {
    // Without an object it is a property of the engine, which the language reports as unknown.
    if (!description) return ''
    const node = this.layer(description)
    return readProperty({ node, origin: this.origin(node) }, property)
  }

  override set_prop(description: string, property: string, value: unknown): string {
    const node = this.layer(description)
    const box = { node, origin: this.origin(node) }
    this.index.stage.update(node.id, propertyChanges(box, property, T(value)))
    return ''
  }

  override command(name: string, parts: [string, unknown][]): string {
    const target = parts[0]?.[0] === 'e' ? T(parts[0][1]) : ''
    if ((name === 'show' || name === 'hide') && target) {
      this.index.stage.update(this.layer(target).id, { visible: name === 'show' })
      return ''
    }
    throw new XtError(`can't find handler ${name}`)
  }

  override dialog(kind: string): never {
    throw new XtError(`${kind} is not supported while playing`)
  }
}
