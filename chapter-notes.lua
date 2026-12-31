--[==[
  chapter-notes.lua — footnotes at the end of each chapter (HTML).

  On a web page there are no page bottoms, so pandoc puts every footnote at
  the end of the document, or (with --reference-location=section) at the end
  of every section, "##" subsections included. This gathers them per chapter
  instead: each "#" heading starts a chapter, and its footnotes are listed
  just before the next "#" heading (the bibliography heading included).
  Numbering runs on through the whole document, as in the PDF.

  With `layout: paper` (the default), where "#" headings are sections, the
  notes are gathered once, at the end of the text, before the bibliography.

  Run it AFTER --citeproc, which is what turns citations into footnotes:
      pandoc ... --citeproc --lua-filter=chapter-notes.lua
]==]

local count = 0
local pending = {}       -- { n, blocks } for the chapter so far

local function take_notes(block)
  return pandoc.walk_block(block, {
    Note = function(note)
      count = count + 1
      local n = tostring(count)
      table.insert(pending, { n = n, blocks = note.content })
      return pandoc.Superscript({
        pandoc.Link(n, "#fn" .. n, "", pandoc.Attr("fnref" .. n, { "footnote-ref" }, { role = "doc-noteref" })),
      })
    end,
  })
end

local function flush(out)
  if #pending == 0 then return end
  local items = {}
  for _, p in ipairs(pending) do
    local blocks = pandoc.Blocks(p.blocks)
    local back = pandoc.Link("↩︎", "#fnref" .. p.n, "",
      pandoc.Attr("", { "footnote-back" }, { role = "doc-backlink" }))
    local last = blocks[#blocks]
    if last and (last.t == "Para" or last.t == "Plain") then
      last.content:insert(pandoc.Space())
      last.content:insert(back)
    else
      blocks:insert(pandoc.Plain({ back }))
    end
    table.insert(items, { pandoc.Div(blocks, pandoc.Attr("fn" .. p.n)) })
  end
  local start = tonumber(pending[1].n)
  out:insert(pandoc.Div(
    { pandoc.HorizontalRule(), pandoc.OrderedList(items, pandoc.ListAttributes(start)) },
    pandoc.Attr("", { "footnotes", "footnotes-end-of-chapter" }, { role = "doc-endnotes" })))
  pending = {}
end

local function layout(meta)
  local v = meta.layout and pandoc.utils.stringify(meta.layout):lower() or ""
  return v == "dissertation" and "dissertation" or "paper"
end

-- Where the bibliography starts: its heading, or the refs block itself.
local function bib_start(blocks)
  for i, b in ipairs(blocks) do
    if b.t == "Div" and b.identifier == "refs" then
      local prev = blocks[i - 1]
      return (prev and prev.t == "Header") and i - 1 or i
    end
  end
  return nil
end

function Pandoc(doc)
  local out = pandoc.Blocks({})
  local chapters = layout(doc.meta) == "dissertation"
  local bib = bib_start(doc.blocks)
  for i, block in ipairs(doc.blocks) do
    if (chapters and block.t == "Header" and block.level == 1) or i == bib then flush(out) end
    out:insert(take_notes(block))
  end
  flush(out)
  doc.blocks = out
  return doc
end
