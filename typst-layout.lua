--[==[
  typst-layout.lua — the PDF's layout, and "no ibid. at the top of a page" (Typst).

  1. Layout. The compile note's `layout:` property chooses how the paper is set:
       layout: paper          (the default) each "#" is a section: headings at
                              the left, no page breaks between them, page
                              numbers at the top right; a title page, without
                              a number, and the text from page 1
       layout: dissertation   each "#" is a chapter: a new page, centred
                              title, page numbers at the bottom centre
     This tells typst-style.typ which, with #dk-layout.update(...). In a
     paper, the bibliography starts on a page of its own.
     `indent-after-headings: false` sets the first paragraph of a section
     flush left (default true: indented, as Turabian has it).
     `footnote-indent: hanging | first-line | aligned` sets how a footnote's
     wrapped lines sit (see footnote_indent below).
     `heading-sizes: [14pt, 12pt, 12pt]` sets the sizes of "#", "##" and
     "###" and below (the last size goes for every deeper level).

  2. Ibid. The citation style writes "Ibid." for a work cited in the note just
     before. Chicago prefers the short form instead ("Le Guin, Left Hand, 15")
     when that note is the first on its page, as a reader can't see the note
     ibid. refers to. Only the PDF knows where pages fall, so for every ibid.
     note this writes both forms, #dk-note([Ibid., 15.], [Le Guin, …, 15.]),
     and typst-style.typ picks one once the pages are laid out. Word and the
     HTML preview, having no fixed pages, keep "Ibid.".

  Run it AFTER --citeproc, with typst-style.typ in the header:
      pandoc ... -t typst --include-in-header=typst-style.typ --citeproc ... --lua-filter=typst-layout.lua
]==]

local function layout(meta)
  local v = meta.layout and pandoc.utils.stringify(meta.layout):lower() or ""
  return v == "dissertation" and "dissertation" or "paper"
end

-- A citation's text. (stringify skips what is inside a note, and a citation
-- citeproc made into a footnote is nothing but a note.)
local function cite_text(cite)
  local first = cite.content[1]
  if #cite.content == 1 and first.t == "Note" then return pandoc.utils.stringify(first.content) end
  return pandoc.utils.stringify(cite.content)
end

-- A length as Typst and CSS both write it ("14pt", "1.2em"), or nil.
local function length(v)
  local s = v and pandoc.utils.stringify(v) or ""
  local num, unit = s:match("^%s*(%d*%.?%d+)%s*(%a+)%s*$")
  local units = { pt = true, em = true, mm = true, cm = true, ["in"] = true }
  return (num and units[unit]) and (num .. unit) or nil
end

-- heading-sizes: [14pt, 12pt, 12pt], for "#", "##", "###" and below.
local function heading_sizes(meta)
  local v = meta["heading-sizes"]
  if not v then return nil end
  local list = (pandoc.utils.type(v) == "List" or v.t == "MetaList") and v or { v }
  local out = {}
  for i, item in ipairs(list) do
    local l = length(item)
    if not l then return nil end
    out[i] = l
  end
  return #out > 0 and out or nil
end

-- footnote-indent: how a footnote's lines sit.
--   hanging     (the default) the number and first line at the margin, the
--               lines it wraps onto indented half an inch
--   first-line  Turabian: the first line indented half an inch, the lines it
--               wraps onto back at the margin ("turabian" works too)
--   aligned     the whole note indented a little, its wrapped lines lined up
--               with its first
local function footnote_indent(meta)
  local v = meta["footnote-indent"] and pandoc.utils.stringify(meta["footnote-indent"]):lower() or ""
  if v == "first-line" or v == "turabian" then return "first-line" end
  if v == "aligned" then return "aligned" end
  return "hanging"
end

-- indent-after-headings: false sets the first paragraph after a heading flush
-- left, as books do; true, the default (Turabian), indents it like the rest.
local function indent_after_headings(meta)
  local v = meta["indent-after-headings"]
  if v == nil then return true end
  if type(v) == "boolean" then return v end
  local s = pandoc.utils.stringify(v):lower()
  return not (s == "false" or s == "no" or s == "0" or s == "off")
end

-- Typst indents a paragraph only when a paragraph comes before it; one
-- straight after a heading gets the same ½ inch by hand.
local INDENT = pandoc.RawInline("typst", "#h(0.5in)")
local function indent_first(doc)
  return doc:walk({ Blocks = function(blocks)
    for i = 2, #blocks do
      if blocks[i].t == "Para" and blocks[i - 1].t == "Header" then
        blocks[i].content:insert(1, INDENT)
      end
    end
    return blocks
  end })
end

local function is_ibid(cite)
  return #cite.citations == 1 and cite_text(cite):lower():find("ibid%.") ~= nil
end

local function typ(blocks)
  local out = pandoc.write(pandoc.Pandoc(blocks), "typst")
  return (out:gsub("^%s+", ""):gsub("%s+$", ""))
end

local function dk_note(ibid, short)
  return pandoc.RawInline("typst", "#dk-note([" .. typ(ibid) .. "], [" .. typ(short) .. "])")
end

-- The short form of each ibid. citation, in document order: citeproc again,
-- on a scrap document where each one follows a citation of another work.
local function short_forms(doc, cites)
  local OTHER = "dk-ibid-other"
  local blocks = pandoc.Blocks({})
  local function cite(c) return pandoc.Para({ pandoc.Cite({ pandoc.Str("x") }, { c }) }) end
  for _, c in ipairs(cites) do
    blocks:insert(cite(pandoc.Citation(c.id, "NormalCitation")))      -- not the first time
    blocks:insert(cite(pandoc.Citation(OTHER, "NormalCitation")))     -- something between
    blocks:insert(cite(c))                                            -- so: the short form
  end
  local meta = {}
  for k, v in pairs(doc.meta) do meta[k] = v end
  local refs = pandoc.List(meta.references or {})
  refs:insert({ id = OTHER, type = "book", title = "Other" })
  meta.references = refs
  meta["suppress-bibliography"] = true
  meta["reference-section-title"] = nil
  local ok, out = pcall(pandoc.utils.citeproc, pandoc.Pandoc(blocks, meta))
  if not ok then
    io.stderr:write("typst-layout.lua: no short forms for ibid. (", tostring(out), ")\n")
    return nil
  end
  local notes = {}
  out:walk({ Cite = function(c)
    local first = c.content[1]
    table.insert(notes, first and first.t == "Note" and first.content or pandoc.Blocks({ pandoc.Plain(c.content) }))
  end })
  local short = {}
  for i = 1, #cites do short[i] = notes[3 * i] end
  return short
end

local function ibid_by_page(doc)
  local cites = {}
  doc:walk({ Cite = function(c) if is_ibid(c) then table.insert(cites, c.citations[1]) end end })
  if #cites == 0 then return doc end
  local short = short_forms(doc, cites)
  if not short or #short ~= #cites then return doc end

  -- A note citeproc made (Cite holding a Note) becomes #dk-note. An ibid.
  -- inside a note the author wrote is marked, and its note handled below.
  local i, alt = 0, {}
  doc = doc:walk({ Cite = function(c)
    if not is_ibid(c) then return nil end
    i = i + 1
    local first = c.content[1]
    if #c.content == 1 and first.t == "Note" then return dk_note(first.content, short[i]) end
    local s = short[i][1]
    alt[tostring(i)] = s and s.content or c.content
    return pandoc.Span(c.content, pandoc.Attr("", { "dk-ibid" }, { n = tostring(i) }))
  end })
  if next(alt) == nil then return doc end
  return doc:walk({ Note = function(note)
    local has = false
    pandoc.walk_block(pandoc.Div(note.content), { Span = function(s) if s.classes:includes("dk-ibid") then has = true end end })
    if not has then return nil end
    local function version(use_short)
      return pandoc.walk_block(pandoc.Div(note.content), { Span = function(s)
        if not s.classes:includes("dk-ibid") then return nil end
        return use_short and alt[s.attributes.n] or s.content
      end }).content
    end
    return dk_note(version(false), version(true))
  end })
end

function Pandoc(doc)
  local which = layout(doc.meta)
  doc = ibid_by_page(doc)
  if indent_after_headings(doc.meta) then doc = indent_first(doc) end
  local blocks = pandoc.Blocks({ pandoc.RawBlock("typst", '#dk-layout.update("' .. which .. '")') })
  local sizes = heading_sizes(doc.meta)
  if sizes then
    blocks:insert(pandoc.RawBlock("typst", "#dk-heading-sizes.update((" .. table.concat(sizes, ", ") .. ",))"))
  end
  blocks:insert(pandoc.RawBlock("typst", '#dk-footnote-indent.update("' .. footnote_indent(doc.meta) .. '")'))
  -- A paper's title page: the text starts on the next page, numbered 1 (the
  -- title page counts as 0, so the next page's own count makes it 1).
  -- (A dissertation's first chapter heading already starts a new page.)
  if which == "paper" and doc.meta.title then
    blocks:insert(pandoc.RawBlock("typst", "#dk-title-page.update(true)\n#counter(page).update(0)\n#pagebreak(weak: true)"))
  end
  for i, block in ipairs(doc.blocks) do
    -- A paper's bibliography starts a new page (a dissertation's chapter rule already does).
    if which == "paper" then
      local nxt = doc.blocks[i + 1]
      local starts = (block.t == "Div" and block.identifier == "refs" and not (doc.blocks[i - 1] and doc.blocks[i - 1].t == "Header"))
        or (block.t == "Header" and nxt and nxt.t == "Div" and nxt.identifier == "refs")
      if starts then blocks:insert(pandoc.RawBlock("typst", "#pagebreak(weak: true)")) end
    end
    blocks:insert(block)
  end
  doc.blocks = blocks
  return doc
end
