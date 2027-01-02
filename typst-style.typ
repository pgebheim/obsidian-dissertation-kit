// typst-style.typ — the look of the PDF (Typst) export.
//
// Added to the document's preamble with --include-in-header. Pandoc's
// Typst template already justifies text and takes the font size, line
// spacing and margins from typst-style.yaml; these rules add the rest,
// for either layout (see typst-layout.lua). page-view.css mirrors them for
// the HTML preview.

// The double-spaced gap between lines (2.5 × 0.65em, as in typst-style.yaml),
// used between paragraphs too, so they are set off by the indent alone.
#let double-gap = 1.625em

// Paragraphs: first line indented half an inch, except after a block quote or
// list. (After a heading too, unless indent-after-headings: false: see
// typst-layout.lua, which adds that indent.)
#set par(spacing: double-gap, first-line-indent: (amount: 0.5in, all: false))

// The layout, set by typst-layout.lua from the compile note's `layout:`:
// "paper" (sections) or "dissertation" (chapters). Read with .final(), so
// every page, the first included, knows the paper's layout.
#let dk-layout = state("dk-layout", "paper")
#let dk-chapters() = dk-layout.final() == "dissertation"
#let dk-title-page = state("dk-title-page", false)   // a paper with a title page
// Sizes of "#", "##", "###"+ (heading-sizes in the compile note).
#let dk-heading-sizes = state("dk-heading-sizes", (14pt, 12pt, 12pt))
// How a footnote's lines sit, from the compile note's `footnote-indent:`
// (typst-layout.lua): "hanging", "first-line" (Turabian) or "aligned".
#let dk-footnote-indent = state("dk-footnote-indent", "hanging")

// Page numbers: top right in a paper (none on its title page, the text
// starting at 1), bottom centre in a dissertation.
#set page(
  header: context if not dk-chapters() and not (dk-title-page.final() and here().page() == 1) {
    align(right, counter(page).display("1"))
  },
  footer: context if dk-chapters() { align(center, counter(page).display("1")) },
)

// Headings: single-spaced, never indented, kept with what follows.
//   dissertation   "#" a chapter: new page, centred, bold
//                  "##" bold · "###" bold italic · "####"+ italic
//   paper          "#" a section: bold · "##" bold italic · "###"+ italic
// Sizes from dk-heading-sizes: 14pt, 12pt, 12pt unless the paper says.
#show heading: set par(leading: 0.65em, first-line-indent: 0pt, justify: false)
#show heading: it => context {
  let rank = if dk-chapters() { it.level } else { it.level + 1 }
  let sizes = dk-heading-sizes.final()
  let size = sizes.at(calc.min(it.level, sizes.len()) - 1)
  if rank == 1 {
    pagebreak(weak: true)
    block(above: 0pt, below: 2em, sticky: true, width: 100%,
      align(center, text(size: size, weight: "bold", it.body)))
  } else {
    block(above: 2.4em, below: 1.4em, sticky: true,
      text(size: size,
        weight: if rank >= 4 { "regular" } else { "bold" },
        style: if rank >= 3 { "italic" } else { "normal" },
        it.body))
  }
}

// A citation note that would read "Ibid.": the short form instead when it is
// the first note on its page (typst-layout.lua writes both).
#let dk-note(ibid, short) = context {
  let earlier = query(selector(footnote).before(here(), inclusive: false))
  let first = earlier.len() == 0 or earlier.last().location().page() != here().page()
  footnote(if first { short } else { ibid })
}

// Footnotes: 10pt, single-spaced.
#show footnote.entry: set text(size: 10pt)
#show footnote.entry: set par(leading: 0.65em, spacing: 0.65em, first-line-indent: 0pt)
#set footnote.entry(gap: 0.6em)
// Each note is indented as a whole, so lines that wrap start where its first
// line does, not at the margin. The number links back to where it is cited.
#show footnote.entry: it => context {
  let style = dk-footnote-indent.final()
  let loc = it.note.location()
  let num = numbering(it.note.numbering, ..counter(footnote).at(loc))
  // Each of the note's paragraphs an explicit par, or Typst doesn't justify
  // them like the text.
  let body = it.note.body
  let paras = ((),)
  for c in (if body.has("children") { body.children } else { (body,) }) {
    if c.func() == parbreak { paras.push(()) } else { paras.at(-1).push(c) }
  }
  let each(f) = block(width: 100%, for (i, p) in paras.filter(p => p.len() > 0).enumerate() {
    f(i, [#if i == 0 { link(loc, super(num)) }#p.join()])
  })
  if style == "first-line" {
    // Turabian: first line in half an inch, the lines it wraps onto at the margin.
    each((i, c) => par(justify: true, first-line-indent: (amount: 0.5in, all: true), c))
  } else if style == "aligned" {
    // The whole note in a little, its wrapped lines under its first.
    pad(left: 1em, each((i, c) => par(justify: true, c)))
  } else {
    // Hanging: the number at the margin, the lines it wraps onto half an inch
    // in, and so the whole of a second paragraph in the note.
    each((i, c) => if i == 0 { par(justify: true, hanging-indent: 0.5in, c) } else { pad(left: 0.5in, par(justify: true, c)) })
  }
}

// Bibliography: single-spaced entries with a blank line between them.
#show <refs>: set par(leading: 0.65em, spacing: 1.3em, first-line-indent: 0pt)

// Block quotes (Turabian 25.2.2): single-spaced, the whole quotation indented
// half an inch, an extra line's space before and after it, no quotation
// marks. A second paragraph within it is indented, with no space between.
#show quote.where(block: true): it => block(
  above: double-gap + 0.65em, below: double-gap + 0.65em, width: 100%, inset: (left: 0.5in),
  {
    set par(leading: 0.65em, spacing: 0.65em, first-line-indent: (amount: 0.5in, all: false))
    it.body
  },
)

// Tables, in the "booktabs" style: a heavier rule above and below, the
// header rule pandoc already draws, no vertical lines; cells single-spaced,
// not justified, never indented.
#show table: set par(leading: 0.65em, spacing: 0.65em, justify: false, first-line-indent: 0pt)
// Cells with no alignment of their own start at the left (pandoc centres the
// whole table, which unaligned cells would otherwise inherit).
#show table: it => block(stroke: (top: 1pt, bottom: 1pt), inset: (y: 2pt), { set align(start); it })
#show figure.where(kind: table): set figure.caption(position: top)
#show figure.caption: set par(leading: 0.65em)
