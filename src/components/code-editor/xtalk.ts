import { StreamLanguage, type StreamParser } from '@codemirror/language'

const KEYWORDS = new Set(
  (
    'on end function command private getprop setprop if then else repeat with while until forever for each ' +
    'exit next pass return switch case default break try catch finally throw global local constant ' +
    'put into after before set get add subtract multiply divide to from by in of the show hide ' +
    'and or not is contains mod div do'
  ).split(' ')
)
const CONSTANTS = new Set('true false empty space comma quote tab cr lf pi'.split(' '))

interface XtalkState {
  comment: boolean
}

const xtalkParser: StreamParser<XtalkState> = {
  startState: () => ({ comment: false }),
  token(stream, state) {
    if (state.comment) {
      if (stream.skipTo('*/')) {
        stream.match('*/')
        state.comment = false
      } else stream.skipToEnd()
      return 'comment'
    }
    if (stream.eatSpace()) return null
    if (stream.match('/*')) {
      state.comment = true
      return 'comment'
    }
    if (stream.match('--') || stream.match('//') || stream.match('#')) {
      stream.skipToEnd()
      return 'comment'
    }
    if (stream.eat('"')) {
      stream.eatWhile(/[^"]/)
      stream.eat('"')
      return 'string'
    }
    if (stream.eatWhile(/\d/)) return 'number'
    // Handler names may hold dots, such as Game.OnUpdate.
    if (stream.eatWhile(/[\w.]/)) {
      const word = stream.current().toLowerCase()
      if (KEYWORDS.has(word)) return 'keyword'
      return CONSTANTS.has(word) ? 'atom' : 'variableName'
    }
    stream.next()
    return null
  },
  languageData: { commentTokens: { line: '--', block: { open: '/*', close: '*/' } } }
}

/** xTalk (LiveCode Script) in the code editor. */
export const xtalk = () => StreamLanguage.define(xtalkParser)
