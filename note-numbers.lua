--[==[
  note-numbers.lua — number the footnotes through the whole paper, for citeproc.

  citeproc decides "Ibid." (and the short form) from each citation's footnote
  number: the same work as in the note numbered one less is "Ibid.". Pandoc
  numbers citations as it reads a file, but Pandoc GUI's embed filter reads
  every embedded note on its own, so the numbers start again at 1 in each
  note, and an "Ibid." across the join between two notes, or after one,
  comes out wrong. This numbers them again through the assembled paper, as
  pandoc does for a single file: each citation in the text is a new note
  (all the works in one citation share it), and a citation inside a
  footnote the author wrote takes that footnote's number.

  Run it after embeds.lua and the citation filters, just BEFORE --citeproc:
      pandoc ... --lua-filter=embeds.lua ... --lua-filter=note-numbers.lua --citeproc
]==]

function Pandoc(doc)
  local n = 0
  local function number(cite, num)
    for _, c in ipairs(cite.citations) do c.note_num = num end
    return cite
  end
  doc.blocks = doc.blocks:walk({
    traverse = "topdown",
    Note = function(note)
      n = n + 1
      local num = n
      return pandoc.Note(pandoc.Blocks(note.content):walk({ Cite = function(c) return number(c, num) end })), false
    end,
    Cite = function(cite)
      n = n + 1
      return number(cite, n), false
    end,
  })
  return doc
end
