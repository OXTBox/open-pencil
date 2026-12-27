import { useDebounceFn } from '@vueuse/core'
import { computed, onBeforeUnmount, ref, watch } from 'vue'

import { resolveEditorProfile } from '@open-pencil/core'
import { useSceneComputed } from '@open-pencil/vue/internal/scene-computed'
import { readScript, scriptProblem, withScript } from '@open-pencil/xtalk'

import type { EditorStore } from '@/app/editor/active-store'

/** How long typing pauses before the script is saved, so a run of typing is one undo step. */
const SAVE_DELAY_MS = 500

export const STARTER_SCRIPT = `on Game.OnStart

end Game.OnStart

on Game.OnUpdate

end Game.OnUpdate`

/** The script being written: the selected layer's, or the page's when nothing is selected. */
export function useScriptDraft(store: EditorStore) {
  const targetId = computed(() => {
    const { selectedIds, currentPageId } = store.state
    if (selectedIds.size > 1) return null
    return [...selectedIds][0] ?? currentPageId
  })
  const target = useSceneComputed(() => {
    const node = targetId.value ? store.graph.getNode(targetId.value) : undefined
    return node ? { id: node.id, name: node.name, script: readScript(node) } : null
  })
  const readOnly = computed(() => !resolveEditorProfile(store.state).edits)

  const draft = ref('')
  /** The layer the unsaved draft belongs to, which may no longer be the selected one. */
  let unsavedFor: string | null = null

  function save() {
    const id = unsavedFor
    unsavedFor = null
    const node = id ? store.graph.getNode(id) : undefined
    if (!node || readScript(node) === draft.value) return
    store.updateNodeWithUndo(node.id, { pluginData: withScript(node, draft.value) }, 'Edit script')
  }
  const saveSoon = useDebounceFn(save, SAVE_DELAY_MS)

  function write(script: string) {
    const id = target.value?.id
    if (!id || readOnly.value) return
    draft.value = script
    unsavedFor = id
    void saveSoon()
  }

  watch(
    () => [target.value?.id, target.value?.script] as const,
    ([id, script]) => {
      if (unsavedFor !== null && unsavedFor === id) return
      save()
      draft.value = script ?? ''
    },
    { immediate: true, flush: 'sync' }
  )
  onBeforeUnmount(save)

  const problem = computed(() => (draft.value.trim() ? scriptProblem(draft.value) : null))

  return { target, draft, problem, readOnly, write, save }
}
