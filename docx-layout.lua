--[==[
  docx-layout.lua — page breaks for the Word export.

  The Word template (made by the plugin from the compile note's properties)
  sets the fonts, spacing, headings, footnotes and page numbers. Page breaks
  that depend on the layout are put in here:
    layout: paper          a title page (when there is a title), and the
                           bibliography on a page of its own
    layout: dissertation   nothing: the template starts every "#" chapter,
                           the bibliography included, on a new page

  Run it AFTER --citeproc (the bibliography is there by then):
      pandoc ... -t docx --reference-doc=… --citeproc ... --lua-filter=docx-layout.lua
]==]

local function layout(meta)
  local v = meta.layout and pandoc.utils.stringify(meta.layout):lower() or ""
  return v == "dissertation" and "dissertation" or "paper"
end

local PAGE_BREAK = pandoc.RawBlock("openxml", '<w:p><w:r><w:br w:type="page"/></w:r></w:p>')

function Pandoc(doc)
  if layout(doc.meta) ~= "paper" then return nil end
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
