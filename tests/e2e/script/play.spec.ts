import type { Page } from '@playwright/test'

import { expect, test, useEditorSetupWithClear } from '#tests/e2e/fixtures'

const editor = useEditorSetupWithClear()
const pill = () => editor.page.locator('[data-mode="preview"]')

/** Draws a rectangle named Ship, selects it, and returns its id. */
function addShip(page: Page): Promise<string> {
  return page.evaluate(() => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const ship = store.graph.createNode('RECTANGLE', store.state.currentPageId, {
      name: 'Ship',
      x: 100,
      y: 100,
      width: 40,
      height: 20
    })
    store.select([ship.id])
    return ship.id
  })
}

function shipX(page: Page, id: string): Promise<number | undefined> {
  return page.evaluate((nodeId) => window.openPencil?.getStore?.().graph.getNode(nodeId)?.x, id)
}

async function writeScript(page: Page, lines: string[]) {
  await page.getByTestId('properties-tab-script').click()
  const panel = page.getByTestId('script-panel')
  await panel.locator('.cm-content').click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText(lines.join('\n'))
  return panel
}

test('Play runs the script written on a layer, and leaving puts the layer back', async () => {
  const { page } = editor
  const ship = await addShip(page)
  const panel = await writeScript(page, [
    'on Game.OnUpdate',
    '  set the left of me to the left of me + 5',
    'end Game.OnUpdate'
  ])
  await panel.getByRole('button', { name: 'Play', exact: true }).click()
  await expect(pill()).toBeVisible()
  await expect.poll(() => shipX(page, ship)).toBeGreaterThan(130)

  await page.keyboard.press('Escape')
  await expect(pill()).toBeHidden()
  expect(await shipX(page, ship)).toBe(100)

  // The script is kept on the layer, and shows again when the layer is selected again.
  await page.evaluate(() => window.openPencil?.getStore?.().clearSelection())
  await expect(panel.locator('.cm-content')).not.toContainText('Game.OnUpdate')
  await page.evaluate((id) => window.openPencil?.getStore?.().select([id]), ship)
  await expect(panel.locator('.cm-content')).toContainText('Game.OnUpdate')
})

test('a script that fails stops play and offers to show it', async () => {
  const { page } = editor
  const ship = await addShip(page)
  const panel = await writeScript(page, [
    'on Game.OnStart',
    '  set the left of me to 300',
    '  set the left of graphic "Nobody" to 3',
    'end Game.OnStart'
  ])
  await panel.getByRole('button', { name: 'Play', exact: true }).click()
  await page.getByRole('button', { name: 'Show script' }).click()
  await expect(pill()).toBeHidden()
  await expect(panel).toBeVisible()
  expect(await shipX(page, ship)).toBe(100)
})
