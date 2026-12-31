--[[
  parenthetical-citations.lua — full footnote first, in-text after.

  The hybrid convention (Chicago, MLA) for works quoted again and again:
  the first citation of a work is a normal footnote; after that the work
  is cited in the running text, never with another note.

  Write every citation the normal way; this filter decides.

    first citation of a work            footnote, formatted by the CSL style
                                         …across the ice.[1]
    later, with a page:
      [@key, p. 89]                      (89)            same work as the last citation
                                         (Le Guin, 89)   another work came in between
      [-@key, p. 89]                     (89)            author already in the sentence
      @key [p. 89]                       Le Guin (89)
    later, without a page:
      [@key]                             (Le Guin)
      [-@key]                            (Left Hand)
      @key                               Le Guin

  These stay footnotes even later, because a note is where commentary goes:
      a prefix:         [see @key, p. 3]   [cf. @key]
      several works:    [@a, p. 1; @b]

  Names follow the notes: one author "Le Guin", two "Gomez and Gumbs",
  three or more "Biran et al."; the short title is added when two works in
  the bibliography share a first author's surname.

  Run it BEFORE --citeproc, so citeproc only sees the citations left over:
      pandoc ... --lua-filter=parenthetical-citations.lua --citeproc ...

  Not per chapter: once a work has had its full note anywhere in the
  document, later citations go in-text.

  Only for `layout: dissertation` in the compile note. A paper (the default)
  keeps every citation a footnote: full the first time, then the short
  form, or "Ibid." for the work cited in the note just before.
]]

local refs = {}          -- id -> reference from the bibliography
local family_count = {}  -- first author's surname -> how many works carry it
local seen = {}          -- ids already given their full footnote
local last_id = nil      -- id of the most recent citation, for "same work"

local function family(person)
  return pandoc.utils.stringify(person.family or person.literal or "")
end

local function first_family(ref)
  local a = ref.author or ref.editor
  if a and a[1] then return family(a[1]) end
  return nil
end

-- "Le Guin" / "Gomez and Gumbs" / "Biran et al."
local function names(ref)
  local a = ref.author or ref.editor
  if not a or not a[1] then return nil end
  if #a == 1 then return family(a[1]) end
  if #a == 2 then return family(a[1]) .. " and " .. family(a[2]) end
  return family(a[1]) .. " et al."
end

local function short_title(ref)
  local t = ref["title-short"] or ref.title
  if t then return pandoc.Emph(pandoc.Inlines(pandoc.utils.stringify(t))) end
  return nil
end

-- Author, plus the short title when the surname alone is ambiguous.
local function label(id)
  local ref = refs[id]
  if not ref then return nil end
  local out = pandoc.Inlines({})
  local n = names(ref)
  if n and n ~= "" then out:insert(pandoc.Str(n)) end
  local fam = first_family(ref)
  if #out == 0 or (family_count[fam] or 0) > 1 then
    local t = short_title(ref)
    if t then
      if #out > 0 then out:insert(pandoc.Str(", ")) end
      out:insert(t)
    end
  end
  if #out == 0 then return nil end
  return out
end

-- ", p. 24" / ", pp. 200-300" / ", 89"  ->  "24" / "200–300" / "89"
local function page_of(suffix)
  local s = pandoc.utils.stringify(suffix)
  s = s:gsub("\u{00A0}", " ")   -- pandoc writes "p." + non-breaking space
  s = s:gsub("^%s*,%s*", ""):gsub("^%s+", ""):gsub("%s+$", "")
  s = s:gsub("^pp?%.%s*", "")
  s = s:gsub("(%d)%s*%-+%s*(%d)", "%1–%2")
  if s == "" then return nil end
  return s
end

local function paren(inlines)
  return pandoc.Inlines({ pandoc.Str("(") }):extend(inlines):extend({ pandoc.Str(")") })
end

-- The in-text form of a later citation, or nil to leave it a footnote.
local function in_text(c)
  if #c.prefix > 0 then return nil end
  local page = page_of(c.suffix)
  local name = label(c.id)

  if c.mode == "AuthorInText" then                       -- @key / @key [p. 3]
    if not name then return nil end
    if page then
      return pandoc.Inlines(name):extend({ pandoc.Space() }):extend(paren({ pandoc.Str(page) }))
    end
    return name
  end

  if c.mode == "SuppressAuthor" then                     -- [-@key] / [-@key, p. 3]
    if page then return paren({ pandoc.Str(page) }) end
    local t = short_title(refs[c.id] or {})
    if t then return paren({ t }) end
    return nil
  end

  if page then                                           -- [@key, p. 3]
    if c.id == last_id or not name then return paren({ pandoc.Str(page) }) end
    return paren(pandoc.Inlines(name):extend({ pandoc.Str(", " .. page) }))
  end
  if name then return paren(name) end                    -- [@key]
  return nil
end

local function Cite(el)
  local cs = el.citations
  local out = nil
  if #cs == 1 and seen[cs[1].id] then out = in_text(cs[1]) end

  for _, x in ipairs(cs) do seen[x.id] = true end
  last_id = cs[#cs].id

  -- Citations are typed "…the ice [@key, p. 3]." with a space before the
  -- bracket; pandoc drops that space for a footnote but keeps it here, so
  -- the result reads "…the ice (3)."
  return out
end

local function layout(meta)
  local v = meta.layout and pandoc.utils.stringify(meta.layout):lower() or ""
  return v == "dissertation" and "dissertation" or "paper"
end

function Pandoc(doc)
  if layout(doc.meta) ~= "dissertation" then return nil end
  for _, ref in ipairs(pandoc.utils.references(doc)) do
    refs[ref.id] = ref
    local fam = first_family(ref)
    if fam then family_count[fam] = (family_count[fam] or 0) + 1 end
  end
  -- Walk in document order, so "first" means first in the text.
  return doc:walk({ traverse = "topdown", Cite = Cite })
end
