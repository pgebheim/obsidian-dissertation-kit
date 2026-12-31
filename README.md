# Dissertation Kit

A live preview of the paper beside your notes, one-click PDF and Word export,
and Chicago footnote citations (first citation a full footnote, later ones in
the text).

## Install on a new machine

1. Install the programs: `brew install pandoc typst`
2. Copy this `dissertation-kit` folder into the vault's `.obsidian/plugins/`.
3. Community plugins → turn on **Dissertation Kit**.
4. Settings → Dissertation Kit → set **Bibliography** if it is not at
   `biblib/bibliography.json`.

Pandoc GUI is not needed: the filters of its that this uses ship in
`pandoc-gui/` (MIT licensed). If Pandoc GUI is installed too, **Install
templates** in the settings adds *Dissertation (PDF, Typst)*, *(Word)* and
*(HTML)* to its export menu, with the same output.

## Use

- **Preview:** the book icon in the left ribbon, or the command
  *Open paper preview*. It shows the paper the open note belongs to and
  re-renders a moment after any of its notes is saved. Opening a chapter or
  section note scrolls the preview to where that note starts. To pin one paper, open
  its compile note and run *Use this note as the paper to preview*.
  Two views, switched with the buttons at the top of the pane:
  **Pages** is the PDF itself, page for page, as the PDF template makes it
  (needs Typst); **Flow** is the HTML version, a sheet per chapter, easier to
  read in a narrow pane.
- **Export from the preview:** the download button at the top of the pane
  (or the commands *Export paper as PDF* / *Export paper as Word*). Same
  output as the templates; saved next to the compile note, named
  after the paper's `title:` (else the compile note), replacing the last
  export, and opened.

## Writing

- A compile note embeds the paper's pieces in order: `![[Introduction]]`,
  `![[Literature Review]]`, … Chapters can embed section notes the same way.
- Chapter titles are `#` headings; headings inside sections are `##` and below.
- Cite with `[@citekey, p. 24]`. A work's first citation becomes a full
  footnote; later ones appear in the text as `(24)` or `(Le Guin, 24)`.
  Citations with "see"/"cf." or several works stay footnotes.
- Compile-note frontmatter: `title`, `author`,
  `reference-section-title: Bibliography`, and `suppress-bibliography: true`
  to leave the bibliography out.

## Files

| File | What it does |
|---|---|
| `parenthetical-citations.lua` | full footnote first, in-text after |
| `chapter-notes.lua` | (HTML) footnotes at the end of each chapter |
| `page-view.lua`, `page-view.css` | (HTML) each chapter on a sheet of paper, styled to look like the PDF; printing from a browser starts each chapter on a new page |
| `typst-style.yaml`, `typst-style.typ` | (PDF) 12pt, double-spaced, justified, ½-inch indents, 1-inch margins, page numbers, chapter headings on a new page, 10pt single-spaced footnotes, hanging-indent bibliography. Set `fontsize`, `linestretch`, `margin` etc. in the compile note to override for one paper |
| `numbered-links.lua` | notes numbered to sort in the sidebar (`03 - Method`): a link with no text of its own, `[[03 - Method]]`, reads as "Method" |
| `typst-anchors.lua` | (Pages preview only) records the page each note starts on, so the preview can scroll to it |
| `html-style.yaml` | (HTML) the language, so the browser hyphenates justified text |
| `chicago-notes-bibliography-subsequent-ibid.csl` | Chicago 18th ed. notes and bibliography, with ibid. |
