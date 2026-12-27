import type { Editor } from '@open-pencil/core'
import { messageStores } from '@open-pencil/vue/i18n'
import type { ScriptError } from '@open-pencil/xtalk'

import { showScriptPanel } from '@/app/ai/chat/panel'
import { toast } from '@/app/shell/ui'

/** Says which script stopped play and why, with a way to open it. */
export function reportScriptStopped(editor: Editor, error: ScriptError) {
  const messages = messageStores.script.get()
  toast.error(messages.stopped({ layer: error.nodeName, error: error.message }), {
    label: messages.showScript,
    run: () => {
      if (error.nodeId === editor.state.currentPageId) editor.clearSelection()
      else editor.select([error.nodeId])
      showScriptPanel()
    }
  })
}
