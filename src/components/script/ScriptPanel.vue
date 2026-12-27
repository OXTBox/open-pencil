<script setup lang="ts">
import { defineAsyncComponent } from 'vue'

import { useMessages } from '@open-pencil/vue/i18n'

import { useEditorStore } from '@/app/editor/active-store'
import { STARTER_SCRIPT, useScriptDraft } from '@/app/xtalk/draft'
import AppButton from '@/components/ui/button/AppButton.vue'
import AppPlaceholder from '@/components/ui/feedback/AppPlaceholder.vue'

const CodeEditor = defineAsyncComponent(() => import('@/components/code-editor/CodeEditor.vue'))

/** The Script tab: the xTalk script of the selected layer, or of the page, and Play. */
const store = useEditorStore()
const messages = useMessages('script')
const { target, draft, problem, readOnly, write, save } = useScriptDraft(store)

function play() {
  save()
  store.togglePlay()
}
</script>

<template>
  <div data-test-id="script-panel" class="flex min-h-0 flex-1 flex-col">
    <header class="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
      <span class="min-w-0 flex-1 truncate text-2xs text-muted">
        {{ target ? messages.scriptOf({ layer: target.name }) : '' }}
      </span>
      <AppButton color="neutral" variant="soft" size="xs" @click="play">
        <icon-lucide-play class="size-3" aria-hidden="true" />
        {{ messages.play }}
      </AppButton>
    </header>

    <AppPlaceholder
      v-if="!target"
      :label="messages.severalSelected"
      :description="messages.severalSelectedHint"
      :fill="false"
      :ui="{ root: 'pt-10' }"
    >
      <template #icon><icon-lucide-scroll-text class="size-4" /></template>
    </AppPlaceholder>
    <CodeEditor
      v-else
      :key="target.id"
      :model-value="draft"
      language="xtalk"
      :read-only="readOnly"
      :label="messages.scriptOf({ layer: target.name })"
      @update:model-value="write"
      @focusout="save"
    />

    <div
      v-if="problem"
      role="alert"
      class="shrink-0 border-t border-error-border bg-error-bg px-3 py-2 text-2xs leading-snug text-error"
    >
      {{ problem }}
    </div>
    <footer
      v-else-if="target && !draft.trim() && !readOnly"
      class="flex shrink-0 border-t border-border px-3 py-2"
    >
      <AppButton color="neutral" variant="ghost" size="xs" @click="write(STARTER_SCRIPT)">
        <icon-lucide-plus class="size-3" aria-hidden="true" />
        {{ messages.addHandlers }}
      </AppButton>
    </footer>
  </div>
</template>
