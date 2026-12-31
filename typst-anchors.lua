--[==[
  typst-anchors.lua — where each note starts, on the PDF's pages (preview only).

  The preview reads copies of the notes, each with an invisible anchor where
  it starts: []{#dk-note-3 .dk-note}. In the Pages view the paper is set by
  Typst, so this turns each anchor into a Typst marker that records the page
  and height it lands on:

      #context [#metadata((id: "dk-note-3", page: 4, y: 151.2))<dk-note>]

  and the preview asks for them with `typst query doc.typ "<dk-note>"`.
  Metadata takes no room, so the pages are the same as the export's.
]==]

local function marker(id)
  return pandoc.RawInline("typst",
    '#context [#metadata((id: "' .. id .. '", page: here().page(), y: here().position().y.pt()))<dk-note>]')
end

function Span(el)
  if el.classes:includes("dk-note") and el.identifier ~= "" then
    return marker(el.identifier)
  end
end
