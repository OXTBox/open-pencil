import type { SceneNode } from '@open-pencil/scene-graph'
import { errorMessage } from '@open-pencil/std/errors'

import { LayerHost, LayerIndex, type ScriptStage } from './host.ts'
import { Ctx, Vars, type Frame, type Handler } from './language/runtime.ts'
import { XtError } from './language/values.ts'
import { readScript } from './script.ts'

/** Milliseconds between two `Game.OnUpdate` messages. */
export const SCRIPT_STEP_MS = 33

/** How long the scripts may take over one message before play stops, in milliseconds. */
const MESSAGE_LIMIT_MS = 2000
/** Passes of a `repeat` between two looks at the clock. */
const PASSES_PER_CHECK = 1024

/** A script that could not be read or stopped with an error, and the layer it is on. */
export class ScriptError extends Error {
  constructor(
    readonly nodeId: string,
    readonly nodeName: string,
    message: string
  ) {
    super(message)
    this.name = 'ScriptError'
  }
}

class Stopwatch {
  private until = Number.POSITIVE_INFINITY
  private passes = 0

  start() {
    this.passes = 0
    this.until = performance.now() + MESSAGE_LIMIT_MS
  }

  pass() {
    if (++this.passes % PASSES_PER_CHECK !== 0 || performance.now() < this.until) return
    // The next pass throws too, so a script that catches this error still comes to an end.
    this.passes = PASSES_PER_CHECK - 1
    throw new XtError('a repeat ran too long and was stopped')
  }
}

interface Shared {
  readonly globals: Vars
  readonly props: Map<string, unknown>
  readonly watch: Stopwatch
  /** The scripts from a layer outwards, its own first. */
  path(node: SceneNode): readonly LayerScript[]
}

class LayerScript extends Ctx {
  private readonly me: string

  constructor(
    readonly node: SceneNode,
    private readonly shared: Shared,
    host: LayerHost
  ) {
    super('', { G: shared.globals, host, props: shared.props })
    this.me = host.describe(node.id)
  }

  override pass() {
    this.shared.watch.pass()
  }

  override lookup(name: string): Handler | null {
    for (const script of this.shared.path(this.node)) {
      const handler = script.handlers.get(name)
      if (handler) return handler
    }
    return null
  }

  override afterPass(handler: Handler, args: unknown[]): unknown {
    const path = this.shared.path(this.node)
    for (const script of path.slice(path.indexOf(this) + 1)) {
      const next = script.handlers.get(handler.key)
      if (next) return script.invoke(next, args)
    }
    return ''
  }

  override meVal() {
    return this.node.type === 'TEXT' ? this.node.text : this.me
  }

  override meDesc() {
    return this.me
  }

  override mePut(_frame: Frame, value: unknown, mode: string) {
    this.putObj(this.me, value, mode)
  }

  override getvar(frame: Frame, name: string): unknown {
    return name.toLowerCase() === 'me' ? this.meVal() : super.getvar(frame, name)
  }
}

/** Runs the scripts of a page's layers. Nothing here keeps time: whoever plays calls `step`. */
export class ScriptPlayer {
  private readonly scripts = new Map<string, LayerScript>()
  private readonly watch = new Stopwatch()

  /** Reads every script on the page; throws a `ScriptError` for one that is not xTalk. */
  constructor(private readonly stage: ScriptStage) {
    const index = new LayerIndex(stage)
    const shared: Shared = {
      globals: new Vars(),
      props: new Map(),
      watch: this.watch,
      path: (node) => this.path(node)
    }
    for (const node of scriptedNodes(stage)) {
      const script = new LayerScript(node, shared, new LayerHost(index, node.id))
      this.scripts.set(node.id, script)
      this.guard(script, () => {
        script.load(readScript(node))
        const [problem] = script.loadErrors
        if (problem) throw new XtError(problem)
      })
    }
  }

  start() {
    this.send('Game.OnStart')
  }

  step() {
    this.send('Game.OnUpdate')
  }

  private path(node: SceneNode): LayerScript[] {
    const path: LayerScript[] = []
    let at: SceneNode | undefined = node
    while (at) {
      const script = this.scripts.get(at.id)
      if (script) path.push(script)
      at = at.parentId ? this.stage.graph.getNode(at.parentId) : undefined
    }
    return path
  }

  /** Every script with a handler of its own for the message runs it. */
  private send(message: string) {
    const key = message.toLowerCase()
    for (const script of this.scripts.values()) {
      const handler = script.handlers.get(key)
      if (handler) this.guard(script, () => script.invoke(handler, []))
    }
  }

  private guard(script: LayerScript, run: () => void) {
    this.watch.start()
    try {
      run()
    } catch (error) {
      throw new ScriptError(script.node.id, script.node.name, errorMessage(error))
    }
  }
}

function scriptedNodes({ graph, pageId }: Pick<ScriptStage, 'graph' | 'pageId'>): SceneNode[] {
  const page = graph.getNode(pageId)
  const layers = graph.flattenTree(pageId).map(({ node }) => node)
  return [...(page ? [page] : []), ...layers].filter((node) => readScript(node) !== '')
}

/** Whether anything on the page has a script to play. */
export function hasScripts(stage: Pick<ScriptStage, 'graph' | 'pageId'>): boolean {
  return scriptedNodes(stage).length > 0
}

/** What is wrong with a script as written, or null; none of its handlers run. */
export function scriptProblem(script: string): string | null {
  try {
    return new Ctx(script).loadErrors[0] ?? null
  } catch (error) {
    return errorMessage(error)
  }
}
