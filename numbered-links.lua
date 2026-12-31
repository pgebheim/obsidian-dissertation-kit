--[==[
  numbered-links.lua — "03 - Method" reads as "Method" in the paper.

  Notes are numbered so they sort in order in the sidebar ("01 - Introduction",
  "02 - Literature Review"). A link written without its own text,
  [[03 - Method]], would print the number too. This drops a leading number
  and separator ("03 - ", "3. ", "03_", "3) ") from the text of links within
  the paper: those Pandoc GUI's embed filter pointed at a heading (#id), and
  those it left as plain text (Span .wikilink). Links out of the paper and
  any other text are untouched; a link written with its own text,
  [[03 - Method|the method]], doesn't start with a number and keeps it.

  Run AFTER Pandoc GUI's embeds.lua, which brings the embedded notes in.
]==]

local function strip(inlines)
  local first = inlines[1]
  if not (first and first.t == "Str") then return nil end
  -- "03" "-" "Method" | "3." "Method" | "03_Method" | "3)" "Method"
  local digits, rest = first.text:match("^(%d+)[%.%)_]?(.*)$")
  if not digits then return nil end
  local out = pandoc.List(inlines)
  if rest ~= "" then
    if first.text:match("^%d+_") then out[1] = pandoc.Str(rest) else return nil end
    return out
  end
  out:remove(1)
  -- " - " after the number, or just a space after "3." / "3)"
  if out[1] and out[1].t == "Space" then out:remove(1) end
  if out[1] and out[1].t == "Str" and out[1].text:match("^[-–—]$") then
    out:remove(1)
    if out[1] and out[1].t == "Space" then out:remove(1) end
  elseif not first.text:match("[%.%)]$") then
    return nil                                  -- "3 Method": not a numbering
  end
  if #out == 0 then return nil end
  return out
end

function Link(el)
  if el.target:sub(1, 1) ~= "#" then return nil end
  local c = strip(el.content)
  if c then el.content = c; return el end
end

function Span(el)
  if not el.classes:includes("wikilink") then return nil end
  local c = strip(el.content)
  if c then el.content = c; return el end
end
