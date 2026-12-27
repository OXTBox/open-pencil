import { expect, test } from 'bun:test'

import { SceneGraph, type NodeType, type SceneNode } from '@open-pencil/scene-graph'
import { hasScripts, readScript, ScriptPlayer, scriptProblem, withScript } from '@open-pencil/xtalk'

function setup() {
  const graph = new SceneGraph()
  const pageId = graph.getPages()[0]?.id ?? graph.rootId
  const add = (
    type: NodeType,
    name: string,
    fields: Partial<SceneNode> = {},
    script = '',
    parentId = pageId
  ) => {
    const node = graph.createNode(type, parentId, { name, ...fields })
    if (script) graph.updateNode(node.id, { pluginData: withScript(node, script) })
    return node
  }
  const play = () =>
    new ScriptPlayer({ graph, pageId, update: (id, changes) => graph.updateNode(id, changes) })
  const get = (node: SceneNode) => graph.getNode(node.id) ?? node
  return { graph, pageId, add, play, get }
}

const handler = (name: string, ...lines: string[]) =>
  [`on ${name}`, ...lines, `end ${name}`].join('\n')

test('a script starts once, then moves its layer on every update', () => {
  const { add, play, get } = setup()
  const ship = add(
    'RECTANGLE',
    'Ship',
    { x: 10, y: 100, width: 40, height: 20 },
    [
      'local sSpeed',
      handler('Game.OnStart', 'put 5 into sSpeed'),
      handler(
        'Game.OnUpdate',
        'put the loc of me into tLoc',
        'add sSpeed to item 1 of tLoc',
        'set the loc of me to tLoc'
      )
    ].join('\n')
  )
  const player = play()
  player.start()
  expect(get(ship).x).toBe(10)
  player.step()
  player.step()
  expect({ x: get(ship).x, y: get(ship).y }).toEqual({ x: 20, y: 100 })
})

test("the page's script reaches layers by name, and layers call its handlers", () => {
  const { graph, pageId, add, play, get } = setup()
  const page = graph.getNode(pageId)
  if (!page) throw new Error('Expected a page')
  const score = add('TEXT', 'Score', { text: '0' })
  add('RECTANGLE', 'Gem', {}, handler('Game.OnUpdate', 'AddPoints 10'))
  graph.updateNode(pageId, {
    pluginData: withScript(
      page,
      [
        'global gScore',
        handler('Game.OnStart', 'put 0 into gScore'),
        handler('AddPoints pMany', 'add pMany to gScore', 'put gScore into field "Score"').replace(
          'end AddPoints pMany',
          'end AddPoints'
        )
      ].join('\n')
    )
  })
  const player = play()
  player.start()
  player.step()
  player.step()
  expect(get(score).text).toBe('20')
})

test('places are measured in the top frame, and names in it come before others', () => {
  const { add, play, get } = setup()
  const other = add('RECTANGLE', 'Ball', { x: 5, y: 5, width: 10, height: 10 })
  const game = add('FRAME', 'Game', { x: 1000, y: 500, width: 640, height: 360 })
  const group = add('FRAME', 'Balls', { x: 100, y: 50, width: 200, height: 200 }, '', game.id)
  const ball = add('RECTANGLE', 'Ball', { width: 10, height: 10 }, '', group.id)
  add(
    'RECTANGLE',
    'Pilot',
    {},
    handler('Game.OnStart', 'set the topLeft of graphic "Ball" to the width of this card,150'),
    game.id
  )
  play().start()
  expect({ x: get(ball).x, y: get(ball).y }).toEqual({ x: 540, y: 100 })
  expect(get(other).x).toBe(5)
})

test('an error names the layer whose script stopped', () => {
  const { add, play } = setup()
  add('RECTANGLE', 'Ship', {}, handler('Game.OnStart', 'set the left of graphic "Nobody" to 3'))
  const player = play()
  expect(() => player.start()).toThrow(expect.objectContaining({ nodeName: 'Ship' }))
})

test('commands that are not there stop play rather than passing silently', () => {
  const { add, play } = setup()
  add('RECTANGLE', 'Ship', {}, handler('Game.OnStart', 'Engine.ResetCamera'))
  const player = play()
  expect(() => player.start()).toThrow()
})

test('a repeat that never ends is stopped, even inside try', () => {
  const { add, play } = setup()
  add(
    'RECTANGLE',
    'Ship',
    {},
    handler(
      'Game.OnStart',
      'repeat forever',
      'try',
      'repeat forever',
      'add 1 to tCount',
      'end repeat',
      'end try',
      'end repeat'
    )
  )
  const player = play()
  expect(() => player.start()).toThrow()
})

test('a blank script is removed, and a page without scripts has nothing to play', () => {
  const { graph, pageId, add } = setup()
  const ship = add('RECTANGLE', 'Ship', {}, 'on hello\nend hello')
  expect(hasScripts({ graph, pageId })).toBe(true)
  const node = graph.getNode(ship.id) ?? ship
  graph.updateNode(ship.id, { pluginData: withScript(node, '  \n') })
  expect(readScript(graph.getNode(ship.id) ?? ship)).toBe('')
  expect(hasScripts({ graph, pageId })).toBe(false)
})

test('a script that is not xTalk is reported before it plays', () => {
  expect(scriptProblem(handler('Game.OnUpdate', 'add 1 to tX'))).toBeNull()
  expect(scriptProblem('on Game.OnUpdate\n  repeat with\nend Game.OnUpdate')).not.toBeNull()
})
