# Filters from Pandoc GUI

Unchanged copies of five Lua filters from Pandoc GUI 3.2.1
(https://github.com/pan4ratte/obsidian-pandoc-gui), MIT licensed (see LICENSE),
so Dissertation Kit works without Pandoc GUI installed:

| Filter | What it does |
|---|---|
| `embeds.lua` | writes `![[embedded notes]]` into the document; links between notes become links to their headings |
| `wikilink_images.lua` | `![[image.png]]` images |
| `math_block.lua` | `$$ … $$` display math |
| `figures.lua`, `table-styles.lua` | (Word) figure and table styling |

To update: copy the same files from a newer Pandoc GUI's `pandoc/filters` folder.

Changed here: `embeds.lua` matches an embed more tolerantly (trimmed, with or
without `.md`, a non-breaking space as a space) and writes each embed it could
not write in to stderr, as `dissertation-kit: embed not written in: …`, for the
preview to show.
`embeds.lua` also takes apart a paragraph of embeds on consecutive lines
(no blank line between them), so each is written in.
