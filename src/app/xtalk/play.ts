import { watch } from 'vue'

import {
  RefusedEditError,
  resolveEditorProfile,
  type Editor,
  type NodePreview
} from '@open-pencil/core'
import {
  hasScripts,
  SCRIPT_STEP_MS,
  ScriptError,
  ScriptPlayer,
  type ScriptStage
} from '@open-pencil/xtalk'

import type { AppEditorState } from '@/app/editor/session/types'
import { reportScriptStopped } from '@/app/xtalk/report'

/** Steps made up for in one frame after a slow one; time beyond them is let go. */
const MAX_STEPS_PER_FRAME = 4

/**
 * Runs the page's xTalk scripts while the canvas previews: started, reset, and paused with it.
 * What the scripts change is a preview of the layers, so leaving puts the document back as it was
 * and records no edit.
 */
export function bindScriptPlay(editor: Editor, state: AppEditorState): () => void {
  let stopRun: (() => void) | null = null

  function stop() {
    stopRun?.()
    stopRun = null
  }

  function run() {
    const { graph } = editor
    const pageId = state.currentPageId
    if (!hasScripts({ graph, pageId })) return

    let preview: NodePreview
    try {
      preview = editor.beginNodePreview('Play scripts')
    } catch (error) {
      // A document that takes no edits shows its design without its scripts.
      if (error instanceof RefusedEditError) return
      throw error
    }
    const update: ScriptStage['update'] = (id, changes) => preview.update(id, changes)

    let frame = 0
    let last = performance.now()
    let due = 0
    stopRun = () => {
      cancelAnimationFrame(frame)
      preview.cancel()
    }

    /** Runs scripts; an error stops play and says which layer's script it was. */
    function attempt(work: () => void): boolean {
      try {
        work()
        return true
      } catch (error) {
        if (!(error instanceof ScriptError)) throw error
        editor.stopPlay()
        stop()
        reportScriptStopped(editor, error)
        return false
      }
    }

    let player: ScriptPlayer | null = null
    const started = attempt(() => {
      player = new ScriptPlayer({ graph, pageId, update })
      player.start()
    })
    if (!started) return

    const step = () => player?.step()

    function tick(now: number) {
      // An edit from elsewhere, or a selection, ends the preview; so does another page.
      if (preview.closed) {
        editor.stopPlay()
        return
      }
      const paused = resolveEditorProfile(state).live?.motion.pausedAt !== null
      due = paused ? 0 : Math.min(due + now - last, MAX_STEPS_PER_FRAME * SCRIPT_STEP_MS)
      last = now
      while (due >= SCRIPT_STEP_MS) {
        due -= SCRIPT_STEP_MS
        if (!attempt(step)) return
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
  }

  const stopWatching = watch(
    () => resolveEditorProfile(state).live?.revision ?? null,
    (revision) => {
      stop()
      if (revision !== null) run()
    },
    { flush: 'sync' }
  )

  return () => {
    stopWatching()
    stop()
  }
}
