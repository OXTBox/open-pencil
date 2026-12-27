import { params } from '@nanostores/i18n'

export const scriptMessageDefaults = {
  tab: 'Script',
  scriptOf: params('Script of {layer}'),
  play: 'Play',
  addHandlers: 'Add game handlers',
  severalSelected: 'Several layers selected',
  severalSelectedHint: 'Select one layer to edit its script, or none for the page’s script.',
  stopped: params('Play stopped in the script of {layer}: {error}'),
  showScript: 'Show script'
}
