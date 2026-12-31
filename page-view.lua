--[==[
  page-view.lua — each chapter on its own "sheet" (HTML).

  Wraps every chapter, from its "#" heading to the next one, in
  <div class="page">, so page-view.css can draw it as a sheet of paper on a
  grey desk, as a word processor's page view does. Not real pages: one sheet
  per chapter, as long as the chapter is. Anything before the first "#"
  heading gets a sheet of its own; so does the bibliography.

  Run it AFTER chapter-notes.lua, so each chapter's footnotes go on its sheet:
      pandoc ... --citeproc --lua-filter=chapter-notes.lua --lua-filter=page-view.lua --css=page-view.css
]==]

function Pandoc(doc)
  local out, page = pandoc.Blocks({}), pandoc.Blocks({})
  local function close()
    if #page > 0 then out:insert(pandoc.Div(page, pandoc.Attr("", { "page" }))) end
    page = pandoc.Blocks({})
  end
  for _, block in ipairs(doc.blocks) do
    if block.t == "Header" and block.level == 1 then close() end
    page:insert(block)
  end
  close()
  doc.blocks = out
  return doc
end
