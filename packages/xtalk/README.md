# @open-pencil/xtalk

Runs xTalk scripts, the language family of HyperCard, on the layers of a page.

| Folder | What it does |
| --- | --- |
| `src/language/` | The language: reading scripts, translating them to JavaScript, values, chunks, dates. Copied from OXTBox's LIB_WEB (commit `228e937`) and published here under MIT |
| `src/script.ts` | Reading and writing the script a layer keeps |
| `src/host.ts` | What a script can see: the page's layers, by name |
| `src/properties.ts` | The properties a script reads and sets on a layer |
| `src/player.ts` | Starts a page's scripts and sends them their messages |

## The copied language files

Keep them as LIB_WEB has them, so they can be copied again; lint and formatting skip the folder. Three lines differ: an unused parameter in `runtime.ts` is spelled `_name`, `runtime.ts` has an
empty `pass()` and `gen.ts` calls it on every pass of a `repeat`, so the player can stop one that never ends.

## Scripts and messages

A script lives in the layer's shared plugin data (namespace `xtalk`, key `script`), so it saves in `.fig` files, and the `eval` command and
AI tools reach it with `getSharedPluginData("xtalk", "script")`.

| Message | When |
| --- | --- |
| `Game.OnStart` | Play starts, once for each script |
| `Game.OnUpdate` | every 33 milliseconds while playing |

The page's own script is asked first, then the layers from back to front. A handler a script calls is looked for in that script, then in the
layers around it, then in the page.

## Layers from a script

`graphic "Ship"`, `field "Score"`, `button "Go"`, `image "Rock"`, `group "Enemies"` and `me` name layers. The word before the name only matters
when two layers share it: `field` then prefers a text. Layers in the script's own top frame come before others. `this card` is that top frame.

Positions are measured from the top left of the top frame a layer is in, as on a card; a top frame's own position is measured on the page.

Properties: `loc`, `left`, `top`, `right`, `bottom`, `topLeft`, `topRight`, `bottomLeft`, `bottomRight`, `rect`, `width`, `height`, `visible`,
`text`, `backgroundColor`, `foregroundColor`, `borderColor`, `lineSize`, `blendLevel`, `angle`, `name`, `id`. Commands on layers: `show`, `hide`.
Anything else stops play with an error rather than being ignored.
