import type { SceneNode } from '@open-pencil/scene-graph'

/** Where a layer keeps its script, as `setSharedPluginData('xtalk', 'script', …)` writes it. */
const PLUGIN_ID = 'xtalk'
const SCRIPT_KEY = 'xtalk/script'

type PluginData = SceneNode['pluginData']
type Scripted = Pick<SceneNode, 'pluginData'>

const isScript = (entry: PluginData[number]) =>
  entry.pluginId === PLUGIN_ID && entry.key === SCRIPT_KEY

/** The layer's xTalk script, or an empty string. */
export function readScript(node: Scripted): string {
  return node.pluginData.find(isScript)?.value ?? ''
}

/** The layer's plugin data with its script replaced; a blank script removes it. */
export function withScript(node: Scripted, script: string): PluginData {
  const others = node.pluginData.filter((entry) => !isScript(entry))
  if (!script.trim()) return others
  return [...others, { pluginId: PLUGIN_ID, key: SCRIPT_KEY, value: script }]
}
