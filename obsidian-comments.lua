--[==[
  obsidian-comments.lua — leave Obsidian's comments out of the paper.

  Obsidian hides what is between two %% marks when a note is read, which
  makes it the place for notes to oneself:
      Biran says so %%check the page%% in the Mémoire.
      %%
      A whole passage left out, over
      several paragraphs.
      %%
  Pandoc knows nothing of them and would print them. This takes them out,
  inline or over whole paragraphs, headings and lists, in the notes the paper
  embeds as much as in the compile note. Code is left alone (a %% there is
  code). A citation inside a comment is left out with it, so it makes no
  footnote and no bibliography entry.

  Run it AFTER embeds.lua (the embedded notes are in by then) and BEFORE the
  citation filters and --citeproc:
      pandoc ... --lua-filter=embeds.lua --lua-filter=obsidian-comments.lua ... --citeproc
]==]

local inside = false          -- between an opening %% and its closing one

-- A string with its commented parts taken out, as the marks fall; the state
-- carries on to the next string.
local function strip(s)
  if not s:find("%%%%") and not inside then return s end
  local out, pos = {}, 1
  while true do
    local at = s:find("%%%%", pos)
    local piece = s:sub(pos, at and at - 1 or #s)
    if not inside then table.insert(out, piece) end
    if not at then break end
    inside = not inside
    pos = at + 2
  end
  return table.concat(out)
end

local blocks_of

local function inlines_of(list)
  local out = pandoc.Inlines({})
  for _, el in ipairs(list) do
    if el.t == "Str" then
      local s = strip(el.text)
      if s ~= "" then out:insert(pandoc.Str(s)) end
    elseif inside then
      -- left out, whatever it is (a Note, a citation, emphasis…), unless a
      -- closing %% is inside it: then what follows the mark stays
      if el.content and (el.t == "Emph" or el.t == "Strong" or el.t == "Span"
          or el.t == "Underline" or el.t == "Strikeout" or el.t == "SmallCaps"
          or el.t == "Superscript" or el.t == "Subscript" or el.t == "Link"
          or el.t == "Quoted" or el.t == "Mark") then
        local kept = inlines_of(el.content)
        if #kept > 0 then el.content = kept; out:insert(el) end
      end
    elseif el.t == "Note" then
      local saved = inside
      inside = false
      el.content = blocks_of(el.content)
      inside = saved
      out:insert(el)
    elseif el.t == "Cite" then
      out:insert(el)
    elseif el.content and pandoc.utils.type(el.content) == "Inlines" then
      el.content = inlines_of(el.content)
      out:insert(el)
    else
      out:insert(el)
    end
  end
  -- Spaces left at the edges, or doubled, where a comment was taken out.
  local tidy = pandoc.Inlines({})
  for _, el in ipairs(out) do
    local blank = el.t == "Space" or el.t == "SoftBreak"
    local last = tidy[#tidy]
    if not (blank and (last == nil or last.t == "Space" or last.t == "SoftBreak")) then tidy:insert(el) end
  end
  while #tidy > 0 and (tidy[#tidy].t == "Space" or tidy[#tidy].t == "SoftBreak") do tidy:remove(#tidy) end
  return tidy
end

local function block_of(block)
  local t = block.t
  if t == "Para" or t == "Plain" or t == "Header" then
    block.content = inlines_of(block.content)
    if #block.content == 0 then return nil end
    return block
  elseif t == "BlockQuote" or t == "Div" then
    block.content = blocks_of(block.content)
    return #block.content > 0 and block or nil
  elseif t == "BulletList" or t == "OrderedList" then
    local items = {}
    for _, item in ipairs(block.content) do
      local kept = blocks_of(item)
      if #kept > 0 then table.insert(items, kept) end
    end
    if #items == 0 then return nil end
    block.content = items
    return block
  elseif inside then
    return nil                 -- code, a table, a rule… inside a comment
  end
  return block
end

blocks_of = function(blocks)
  local out = pandoc.Blocks({})
  for _, block in ipairs(blocks) do
    local kept = block_of(block)
    if kept then out:insert(kept) end
  end
  return out
end

function Pandoc(doc)
  inside = false
  doc.blocks = blocks_of(doc.blocks)
  return doc
end
