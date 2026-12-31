--[==[
  page-view.lua — each chapter on its own "sheet" (HTML).

  Wraps every chapter, from its "#" heading to the next one, in
  <div class="page">, so page-view.css can draw it as a sheet of paper on a
  grey desk, as a word processor's page view does. Not real pages: one sheet
  per chapter, as long as the chapter is. Anything before the first "#"
  heading gets a sheet of its own; so does the bibliography.

  The compile note's mainfont, fontsize, linestretch and heading-sizes are
  passed to page-view.css, as they are to the PDF.

  With `layout: paper` (the default), "#" headings are sections: the whole
  text is one sheet (class "paper"), after the title page, and the
  bibliography another.

  Run it AFTER chapter-notes.lua, so each chapter's footnotes go on its sheet:
      pandoc ... --citeproc --lua-filter=chapter-notes.lua --lua-filter=page-view.lua --css=page-view.css
]==]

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

-- indent-after-headings: false sets the first paragraph after a heading flush
-- left, as books do; true, the default (Turabian), indents it like the rest.
local function indent_after_headings(meta)
  local v = meta["indent-after-headings"]
  if v == nil then return true end
  if type(v) == "boolean" then return v end
  local s = pandoc.utils.stringify(v):lower()
  return not (s == "false" or s == "no" or s == "0" or s == "off")
end

-- The paper's own font, size, spacing and heading sizes, as CSS variables.
local function style(meta)
  local vars = {}
  local rules = indent_after_headings(meta)
    and " .page :is(h1, h2, h3, h4, h5, h6) + p { text-indent: var(--indent); }" or ""
  if meta.mainfont then
    local font = pandoc.utils.stringify(meta.mainfont):gsub('[\"\\;{}<>]', "")
    if font ~= "" then table.insert(vars, '--serif: "' .. font .. '", "Times New Roman", serif;') end
  end
  local size = length(meta.fontsize)
  if size then table.insert(vars, "--text-size: " .. size .. ";") end
  local stretch = tonumber(meta.linestretch and pandoc.utils.stringify(meta.linestretch) or "")
  -- Typst puts linestretch × 0.65em between lines, plus about 0.65em of letter
  -- height: so 2.5 (double) is about 2.27 lines of CSS.
  if stretch then table.insert(vars, string.format("--double: %.3f;", 0.65 * stretch + 0.65)) end
  local sizes = heading_sizes(meta)
  if sizes then
    for i = 1, 3 do table.insert(vars, "--h" .. i .. ": " .. (sizes[i] or sizes[#sizes]) .. ";") end
  end
  if #vars == 0 and rules == "" then return nil end
  return pandoc.RawBlock("html", "<style>:root { " .. table.concat(vars, " ") .. " }" .. rules .. "</style>")
end

function Pandoc(doc)
  local chapters = layout(doc.meta) == "dissertation"
  local out, page = pandoc.Blocks({}), pandoc.Blocks({})
  local classes = chapters and { "page" } or { "page", "paper" }
  local function close()
    if #page > 0 then out:insert(pandoc.Div(page, pandoc.Attr("", classes))) end
    page = pandoc.Blocks({})
    classes = { "page" }
  end
  local bib = bib_start(doc.blocks)
  for i, block in ipairs(doc.blocks) do
    if (chapters and block.t == "Header" and block.level == 1) or i == bib then close() end
    page:insert(block)
  end
  close()
  local css = style(doc.meta)
  if css then out:insert(1, css) end
  doc.blocks = out
  return doc
end
