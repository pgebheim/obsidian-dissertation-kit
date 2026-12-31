// typst-style.typ — the dissertation look for the PDF (Typst) export.
//
// Added to the document's preamble with --include-in-header. Pandoc's
// Typst template already justifies text and takes the font size, line
// spacing, margins and page numbers from typst-style.yaml; these rules add
// the rest. page-view.css mirrors them for the HTML preview.

// The double-spaced gap between lines (2.5 × 0.65em, as in typst-style.yaml),
// used between paragraphs too, so they are set off by the indent alone.
#let double-gap = 1.625em

// Paragraphs: first line indented half an inch, except right after a heading.
#set par(spacing: double-gap, first-line-indent: (amount: 0.5in, all: false))

// Headings: single-spaced, never indented.
#show heading: set par(leading: 0.65em)
#show heading: set block(above: 2.4em, below: 1.4em)

// Chapters ("#"): a new page, centred, bold, 14pt.
#show heading.where(level: 1): set align(center)
#show heading.where(level: 1): set text(size: 14pt)
#show heading.where(level: 1): set block(above: 0pt, below: 2em)
#show heading.where(level: 1): it => pagebreak(weak: true) + it

// Sections ("##"): bold, 12pt. Subsections ("###" and below): bold italic.
#show heading.where(level: 2): set text(size: 12pt)
#show heading.where(level: 3): set text(size: 12pt, style: "italic")
#show heading.where(level: 4): set text(size: 12pt, style: "italic", weight: "regular")

// Footnotes: 10pt, single-spaced.
#show footnote.entry: set text(size: 10pt)
#show footnote.entry: set par(leading: 0.65em, spacing: 0.65em, first-line-indent: 0pt)
#set footnote.entry(gap: 0.6em)

// Bibliography: single-spaced entries with a blank line between them.
#show <refs>: set par(leading: 0.65em, spacing: 1.3em, first-line-indent: 0pt)

// Block quotes: single-spaced.
#show quote.where(block: true): set par(leading: 0.65em, first-line-indent: 0pt)

// Tables, in the "booktabs" style: a heavier rule above and below, the
// header rule pandoc already draws, no vertical lines; cells single-spaced,
// not justified, never indented.
#show table: set par(leading: 0.65em, spacing: 0.65em, justify: false, first-line-indent: 0pt)
// Cells with no alignment of their own start at the left (pandoc centres the
// whole table, which unaligned cells would otherwise inherit).
#show table: it => block(stroke: (top: 1pt, bottom: 1pt), inset: (y: 2pt), { set align(start); it })
#show figure.where(kind: table): set figure.caption(position: top)
#show figure.caption: set par(leading: 0.65em)
