--[==[
  docx-layout.lua — page breaks for the Word export.

  The Word template (made by the plugin from the compile note's properties)
  sets the fonts, spacing, headings, footnotes and page numbers. Page breaks
  that depend on the layout are put in here:
    layout: paper          a title page (when there is a title), and the
                           bibliography on a page of its own
    layout: dissertation   nothing: the template starts every "#" chapter,
                           the bibliography included, on a new page

  indent-after-headings (default true) indents the first paragraph after a
  heading, as Turabian has it; false leaves it flush left, as books do.

  Run it AFTER --citeproc (the bibliography is there by then):
      pandoc ... -t docx --reference-doc=… --citeproc ... --lua-filter=docx-layout.lua
]==]

local function layout(meta)
  local v = meta.layout and pandoc.utils.stringify(meta.layout):lower() or ""
  return v == "dissertation" and "dissertation" or "paper"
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

local PAGE_BREAK = pandoc.RawBlock("openxml", '<w:p><w:r><w:br w:type="page"/></w:r></w:p>')

-- Pandoc gives the paragraph after a heading Word's "First Paragraph" style,
-- flush left. This asks for "Body Text", indented like the rest, for the run
-- of paragraphs after a heading (all of them: pandoc would call the one after
-- a styled block "first" in turn). A paragraph after a quote or list keeps
-- pandoc's own style.
local function indent_first(doc)
  local BODY = pandoc.Attr("", {}, { ["custom-style"] = "Body Text" })
  return doc:walk({ Blocks = function(blocks)
    local out, i = pandoc.Blocks({}), 1
    while i <= #blocks do
      local block = blocks[i]
      out:insert(block)
      i = i + 1
      if block.t == "Header" and blocks[i] and blocks[i].t == "Para" then
        local run = pandoc.Blocks({})
        while blocks[i] and blocks[i].t == "Para" do run:insert(blocks[i]); i = i + 1 end
        out:insert(pandoc.Div(run, BODY))
      end
    end
    return out
  end })
end

function Pandoc(doc)
  if indent_after_headings(doc.meta) then doc = indent_first(doc) end
  if layout(doc.meta) ~= "paper" then return doc end
  local blocks = pandoc.Blocks({})
  if doc.meta.title then blocks:insert(PAGE_BREAK) end      -- after the title page
  for i, block in ipairs(doc.blocks) do
    local nxt = doc.blocks[i + 1]
    local starts = (block.t == "Div" and block.identifier == "refs" and not (doc.blocks[i - 1] and doc.blocks[i - 1].t == "Header"))
      or (block.t == "Header" and nxt and nxt.t == "Div" and nxt.identifier == "refs")
    if starts then blocks:insert(PAGE_BREAK) end
    blocks:insert(block)
  end
  doc.blocks = blocks
  return doc
end
