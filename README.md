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

## Sources: Zotero, Better BibTeX and Ibis

Citing and rendering are split between two tools:

- **Ibis** (https://ibiscite.org) is for citing while writing: type `@` to
  search the Zotero library, and it inserts `[@key, p. 24]`. In its settings,
  turn on Zotero. Its own citation display doesn't know this plugin's
  first-footnote-then-in-text rule, so turn off *Show citations in the
  style* and read the preview instead.
- **Better BibTeX** (a Zotero add-on) keeps the file this plugin renders
  from. Install it first: download the `.xpi` from
  https://github.com/retorquere/zotero-better-bibtex/releases, then in Zotero
  *Tools → Plugins* → gear → *Install Plugin From File…*, and restart Zotero.
  (Zotero's own "CSL JSON" export is a one-off snapshot, and its entries may
  not carry the citation keys.) Then, in Zotero, right-click *My Library* → *Export…* → **Better CSL JSON**,
  tick **Keep updated**, and save it as `biblib/bibliography.json` in the
  vault (or set **Bibliography** to wherever it goes). Export the whole
  library, not a collection, so anything cited is in it. Ibis uses Better
  BibTeX's keys, so what it inserts matches the file; pin a key in Better
  BibTeX to keep it from changing when a title or year is corrected.

## Writing

- A compile note embeds the paper's pieces in order: `![[01 - Introduction]]`,
  `![[02 - Literature Review]]`, … Notes can embed other notes the same way.
- Cite with `[@citekey, p. 24]`, `[see @citekey]`, `[@a, p. 3; @b]`.
- A comment goes in the same brackets, after the page:
  `[see @citekey, p. 248, where Genly still calls Estraven "he"]` gives
  "See Le Guin, *Left Hand*, 248, where Genly still calls Estraven "he"."
  (or "See ibid., 248, where…"). No semicolons in a comment: inside the
  brackets a semicolon starts another citation. For a longer note with a
  citation inside it, write a footnote: `^[Le Guin defends this in her
  essay, [@citekey, p. 9].]`
- Compile-note frontmatter (all optional; these are the defaults). The
  command *Add paper properties to the manuscript* adds whichever are
  missing, leaving the rest alone:

  ```yaml
  title: …
  author: …
  reference-section-title: Bibliography
  layout: paper                # or dissertation, see below
  mainfont: Times New Roman    # any installed font
  fontsize: 12pt
  linestretch: 2.5             # 2.5 = double spacing; 1 = single
  heading-sizes:               # "#", "##", "###" and below
    - 14pt
    - 12pt
    - 12pt
  indent-after-headings: true  # false: a section's first paragraph flush left, as in books
  footnote-indent: hanging     # wrapped lines ½ inch in; first-line: Turabian (first
                               # line ½ inch in, the rest at the margin); aligned
  margin:                      # PDF only
    x: 1in
    y: 1in
  ```

  `suppress-bibliography: true` leaves the bibliography out. Both previews,
  the PDF and the Word export follow these (Flow ignores `margin`). For Word,
  the plugin makes a Word template from them at each export: Word's own
  styles (Normal, Heading 1–3, Title, Footnote Text, Bibliography…) set to
  match, so she can still adjust the document in Word through its styles.
  Pandoc GUI's *Dissertation (Word)* template uses one made with the
  defaults when **Install templates** is pressed. `layout`:

| | `layout: paper` (the default) | `layout: dissertation` |
|---|---|---|
| `#` headings | sections: bold 14pt, at the left, no page break | chapters: a new page, centred, 14pt |
| Title | on a page of its own, unnumbered; the text starts at page 1 | on a page of its own |
| Page numbers | top right | bottom centre |
| Citations | all footnotes, Chicago notes: full the first time in the paper, then short (*Le Guin, Left Hand, 20*), *Ibid.* for the work in the note just before, except as the first note on a page (PDF only: Word and the preview's Flow view have no fixed pages) | first citation a full footnote; later ones in the text, `(24)` or `(Le Guin, 24)`; "see"/"cf." or several works stay footnotes |
| Bibliography | on a new page | on a new page |

## Files

| File | What it does |
|---|---|
| `parenthetical-citations.lua` | (`layout: dissertation`) full footnote first, in-text after |
| `chapter-notes.lua` | (HTML) footnotes at the end of each chapter |
| `page-view.lua`, `page-view.css` | (HTML) each chapter on a sheet of paper, styled to look like the PDF; printing from a browser starts each chapter on a new page |
| `typst-style.yaml`, `typst-style.typ` | (PDF) Times New Roman (`mainfont`), 12pt, double-spaced, justified, ½-inch indents, 1-inch margins, page numbers, chapter headings on a new page, 10pt single-spaced footnotes, hanging-indent bibliography. Set `fontsize`, `linestretch`, `margin` etc. in the compile note to override for one paper |
| `obsidian-comments.lua` | Obsidian comments, `%%like this%%` or over several lines and paragraphs, are left out of the PDF, Word and previews |
| `numbered-links.lua` | notes numbered to sort in the sidebar (`03 - Method`): a link with no text of its own, `[[03 - Method]]`, reads as "Method" |
| `note-numbers.lua` | numbers the citations through the whole paper, which embedding notes one by one would restart, so *Ibid.* is right across notes |
| `typst-layout.lua` | (PDF) the `layout`, and the short form instead of *Ibid.* as the first note on a page |
| `docx-layout.lua` | (Word) the title page and bibliography page breaks; the Word template is made by the plugin |
| `typst-anchors.lua` | (Pages preview only) records the page each note starts on, so the preview can scroll to it |
| `html-style.yaml` | (HTML) the language, so the browser hyphenates justified text |
| `chicago-notes-bibliography-subsequent-ibid.csl` | Chicago 18th ed. notes and bibliography, with ibid. |
