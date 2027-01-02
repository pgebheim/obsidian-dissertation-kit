/*
  Dissertation Kit

  1. Pandoc GUI templates. "Install templates" adds three templates to Pandoc
     GUI, "Dissertation (HTML)", "(PDF, Typst)" and "(Word)", pointing at
     the citation style and Lua filters that ship in this plugin's folder:
       parenthetical-citations.lua  a work's first citation is a full footnote,
                                    later ones are cited in the text
       chapter-notes.lua            (HTML) footnotes at the end of each chapter
       page-view.lua + .css         (HTML) each chapter on its own sheet of paper,
                                    styled to look like the PDF
       typst-style.yaml + .typ      (PDF) 12pt, double-spaced, justified, indents,
                                    headings, footnotes, bibliography
       typst-layout.lua             (PDF) paper or dissertation layout; no ibid.
                                    as the first note on a page
       docx-layout.lua              (Word) title page and bibliography page breaks;
                                    the Word template itself is made at export
                                    from the compile note (wordStyles below)
       obsidian-comments.lua        %%comments%% left out
       numbered-links.lua           [[03 - Method]] reads as "Method"
       note-numbers.lua             footnotes numbered through the whole paper,
                                    so "Ibid." is right across embedded notes
       html-style.yaml              (HTML) language, for hyphenation
       chicago-notes-bibliography-subsequent-ibid.csl

  2. Live preview. A side pane showing the paper, re-rendered a moment after
     any note in it is saved, and scrolled to the note that is open. Two views:
       Pages  the PDF itself: pandoc and Typst run exactly as the PDF template
              does, and the pages are drawn with Obsidian's own PDF reader.
       Flow   the HTML template's output: chapters on sheets, no page breaks.
     Both use Pandoc GUI's embed filter, so what they show is what the
     exports make.
       typst-anchors.lua            (Pages) where each note starts, on the pages

  Needs: pandoc; Typst for PDF and the Pages view. Pandoc GUI's embed, image,
  math and Word filters ship in pandoc-gui/ (MIT, see its LICENSE), so Pandoc
  GUI itself is only needed for its export menu and the templates.
*/

const obsidian = require("obsidian");
const { Plugin, ItemView, PluginSettingTab, Setting, Notice, TFile, FileSystemAdapter, Menu, setIcon, loadPdfJs } = obsidian;
const { execFile } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const VIEW_TYPE = "dissertation-kit-preview";
const GUI_ID = "pandoc-gui";
const CSL = "chicago-notes-bibliography-subsequent-ibid.csl";
const MAX_DEPTH = 8;
const DEBOUNCE_MS = 400;
const PAGE_GAP = 16;          // px between pages, and around them
const MAX_SCALE = 1.75;       // px per pt: pages stop growing past this width

// The compile note's properties, with the values the paper uses when one is
// missing (typst-style.yaml, page-view.css, the Word template), for "Add paper
// properties". Title and author are the writer's to fill in.
const PAPER_PROPERTIES = {
  "reference-section-title": "Bibliography",
  layout: "paper",
  mainfont: "Times New Roman",
  fontsize: "12pt",
  linestretch: 2.5,
  "heading-sizes": ["14pt", "12pt", "12pt"],
  "indent-after-headings": true,
  "footnote-indent": "hanging",
  margin: { x: "1in", y: "1in" },
};

const DEFAULTS = {
  compileNote: "",                         // "" = work it out from the open note
  bibliography: "biblib/bibliography.json",
  pandocPath: "",                          // "" = find pandoc on the usual paths
  typstPath: "",                           // "" = find typst on the usual paths
  previewMode: "pages",                    // "pages" | "flow"
};

// Pandoc GUI writes the embeds file with % escapes; it decodes what it reads.
const escape = (s) => s.replace(/%/g, "%25").replace(/\t/g, "%09").replace(/\n/g, "%0A");

// A note's text with an invisible anchor, []{#id}, where its writing starts,
// so the preview can scroll to it. Used only for the preview's copies.
//   on its first heading:   ## []{#id}Title
//   on its first paragraph: []{#id}First words…
//   before anything else (an embed, a list, a table…): on a line of its own,
//   so an embed standing alone on its line still reads as an embed.
function markNote(text, id) {
  const lines = text.split("\n");
  let i = 0;
  if (/^---\s*$/.test(lines[0])) {
    for (let j = 1; j < lines.length; j++) {
      if (/^(---|\.\.\.)\s*$/.test(lines[j])) { i = j + 1; break; }
    }
  }
  while (i < lines.length && lines[i].trim() === "") i++;
  const span = `[]{#${id} .dk-note}`;
  if (i >= lines.length) { lines.push("", span); return lines.join("\n"); }
  const line = lines[i];
  const heading = line.match(/^(#{1,6})\s+(.*)$/);
  if (heading) lines[i] = `${heading[1]} ${span}${heading[2]}`;
  else if (/^\s*(!\[\[|[|>*+-]|\d+[.)]\s|```|~~~|:::|<|\[\^)/.test(line)) lines.splice(i, 0, span, "");
  else lines[i] = span + line;
  return lines.join("\n");
}

// Run a program; resolves { stdout, stderr }, rejects with the error and stderr.
function run(cmd, args, opts) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, Object.assign({ maxBuffer: 64 * 1024 * 1024 }, opts), (err, stdout, stderr) => {
      if (err) { err.stderr = stderr; reject(err); } else resolve({ stdout, stderr });
    });
  });
}


// ---------------------------------------------------------------- Word template
//
// Pandoc takes a Word file's look (styles, margins, header and footer) from a
// "reference doc". This one is made for each export from the compile note's
// properties, to match the PDF: pandoc's own reference doc, unzipped, its
// styles rewritten, page setup and page numbers added, zipped again (macOS's
// zip and unzip).

// A length in points, from "12pt", "1in", "2.5cm", "25mm" or "1.2em".
function lengthPt(v, em = 12) {
  const m = String(v == null ? "" : v).trim().match(/^(\d*\.?\d+)\s*(pt|em|mm|cm|in)$/);
  if (!m) return null;
  return parseFloat(m[1]) * { pt: 1, em, mm: 72 / 25.4, cm: 72 / 2.54, in: 72 }[m[2]];
}

const xmlEscape = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// The compile note's properties, with the PDF's defaults.
function wordSettings(fm) {
  fm = fm || {};
  const size = lengthPt(fm.fontsize) || 12;
  const stretch = Number(fm.linestretch) > 0 ? Number(fm.linestretch) : 2.5;
  const raw = fm["heading-sizes"];
  const hs = (Array.isArray(raw) ? raw : raw != null ? [raw] : []).map((h) => lengthPt(h, size)).filter(Boolean);
  const heads = hs.length ? [0, 1, 2].map((i) => hs[Math.min(i, hs.length - 1)]) : [14, 12, 12];
  const m = fm.margin;
  const side = (k) => lengthPt(m && typeof m === "object" ? m[k] : m) || 72;
  return {
    layout: String(fm.layout || "").toLowerCase() === "dissertation" ? "dissertation" : "paper",
    font: (typeof fm.mainfont === "string" && fm.mainfont.trim()) || "Times New Roman",
    size, stretch, heads,
    marginX: side("x"), marginY: side("y"),
    titlePage: !!fm.title,
    footnotes: /^(first-line|turabian)$/i.test(String(fm["footnote-indent"] || "")) ? "first-line"
      : /^aligned$/i.test(String(fm["footnote-indent"] || "")) ? "aligned" : "hanging",
  };
}

// styles.xml, rewritten.
function wordStyles(xml, s) {
  const tw = (pt) => Math.round(pt * 20);          // twentieths of a point
  const hp = (pt) => Math.round(pt * 2);           // half points
  const font = xmlEscape(s.font);
  const fonts = `<w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:eastAsia="${font}" w:cs="${font}"/>`;
  // Word's "double" is 2 × single; Typst's linestretch 2.5 is about that, 1 is single.
  const line = Math.round(240 * (1 + (s.stretch - 1) * 2 / 3));
  const single = `w:line="240" w:lineRule="auto"`;
  const rPr = (pt, { b = false, i = false } = {}) =>
    `<w:rPr>${fonts}${b ? "<w:b/><w:bCs/>" : "<w:b w:val=\"0\"/><w:bCs w:val=\"0\"/>"}${i ? "<w:i/><w:iCs/>" : "<w:i w:val=\"0\"/><w:iCs w:val=\"0\"/>"}<w:color w:val="000000"/><w:sz w:val="${hp(pt)}"/><w:szCs w:val="${hp(pt)}"/></w:rPr>`;
  // Pandoc's own styles; the rest (Normal, Heading 1…, Title…) are Word's built-in ones.
  const CUSTOM = new Set(["FirstParagraph", "Compact", "Author", "Date", "TableCaption", "ImageCaption"]);
  const para = (id, name, basedOn, pPr, r, extra = "") =>
    `<w:style w:type="paragraph"${id === "Normal" ? ' w:default="1"' : ""}${CUSTOM.has(id) ? ' w:customStyle="1"' : ""} w:styleId="${id}"><w:name w:val="${name}"/>` +
    (basedOn ? `<w:basedOn w:val="${basedOn}"/>` : "") + extra + `<w:qFormat/><w:pPr>${pPr}</w:pPr>${r || ""}</w:style>`;

  // Theme fonts and colours out everywhere (pandoc's headings are blue).
  xml = xml.replace(/<w:rFonts [^>]*\/>/g, fonts).replace(/<w:color [^>]*\/>/g, "");
  xml = xml.replace(/<w:rPrDefault>[\s\S]*?<\/w:rPrDefault>/,
    `<w:rPrDefault><w:rPr>${fonts}<w:sz w:val="${hp(s.size)}"/><w:szCs w:val="${hp(s.size)}"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault>`);
  xml = xml.replace(/<w:pPrDefault>[\s\S]*?<\/w:pPrDefault>/, `<w:pPrDefault><w:pPr><w:spacing w:after="0" ${single}/></w:pPr></w:pPrDefault>`);

  const chapters = s.layout === "dissertation";
  const heading = (level) => {
    // As typst-style.typ: in a paper "#" ranks as a section ("##" of a dissertation).
    const rank = chapters ? level : level + 1;
    const pt = s.heads[Math.min(level, 3) - 1];
    const keep = `<w:keepNext/><w:keepLines/>`;
    const lvl = `<w:outlineLvl w:val="${level - 1}"/>`;
    if (rank === 1) {
      return para(`Heading${level}`, `heading ${level}`, "Normal",
        `${keep}<w:pageBreakBefore/><w:spacing w:before="0" w:after="${tw(2 * s.size)}" ${single}/><w:jc w:val="center"/>${lvl}`,
        rPr(pt, { b: true }), `<w:next w:val="FirstParagraph"/>`);
    }
    return para(`Heading${level}`, `heading ${level}`, "Normal",
      `${keep}<w:spacing w:before="${tw(2.4 * s.size)}" w:after="${tw(1.4 * s.size)}" ${single}/><w:jc w:val="left"/>${lvl}`,
      rPr(pt, { b: rank < 4, i: rank >= 3 }), `<w:next w:val="FirstParagraph"/>`);
  };

  const styles = {
    Normal: para("Normal", "Normal", null, `<w:spacing w:after="0" ${single}/>`, rPr(s.size)),
    BodyText: para("BodyText", "Body Text", "Normal",
      `<w:spacing w:before="0" w:after="0" w:line="${line}" w:lineRule="auto"/><w:ind w:firstLine="720"/><w:jc w:val="both"/>`, ""),
    FirstParagraph: para("FirstParagraph", "First Paragraph", "BodyText", `<w:ind w:firstLine="0"/>`, "", `<w:next w:val="BodyText"/>`),
    Compact: para("Compact", "Compact", "BodyText", `<w:ind w:firstLine="0"/>`, ""),
    Title: para("Title", "Title", "Normal", `<w:spacing w:after="${tw(0.8 * s.size)}" ${single}/><w:jc w:val="center"/>`, rPr(1.5 * s.size, { b: true })),
    Subtitle: para("Subtitle", "Subtitle", "Normal", `<w:spacing w:after="${tw(0.8 * s.size)}" ${single}/><w:jc w:val="center"/>`, rPr(1.25 * s.size, { b: true })),
    Author: para("Author", "Author", "Normal", `<w:spacing w:after="0" ${single}/><w:jc w:val="center"/>`, rPr(s.size)),
    Date: para("Date", "Date", "Normal", `<w:spacing w:after="0" ${single}/><w:jc w:val="center"/>`, rPr(s.size)),
    // Single-spaced, indented half an inch as a whole, a line's space before and after.
    BlockText: para("BlockText", "Block Text", "BodyText",
      `<w:contextualSpacing/><w:spacing w:before="${tw(s.size)}" w:after="${tw(s.size)}" ${single}/><w:ind w:left="720" w:firstLine="0"/>`, ""),
    FootnoteText: para("FootnoteText", "Footnote Text", "Normal",
      // 2pt smaller, single-spaced, justified; indented as footnote-indent says (as in the PDF)
      `<w:spacing w:after="${tw(0.6 * (s.size - 2))}" ${single}/>` +
      ({ hanging: `<w:ind w:left="720" w:hanging="720"/>`, "first-line": `<w:ind w:left="0" w:firstLine="720"/>`,
         aligned: `<w:ind w:left="${tw(s.size - 2)}"/>` })[s.footnotes] + `<w:jc w:val="both"/>`,
      rPr(s.size - 2)),
    Bibliography: para("Bibliography", "Bibliography", "Normal",
      `<w:spacing w:after="${tw(1.3 * s.size)}" ${single}/><w:ind w:left="720" w:hanging="720"/><w:jc w:val="left"/>`, ""),
    TableCaption: para("TableCaption", "Table Caption", "Normal", `<w:keepNext/><w:spacing w:before="${tw(s.size)}" w:after="${tw(0.5 * s.size)}" ${single}/><w:jc w:val="center"/>`, ""),
    ImageCaption: para("ImageCaption", "Image Caption", "Normal", `<w:spacing w:before="${tw(0.5 * s.size)}" w:after="${tw(s.size)}" ${single}/><w:jc w:val="center"/>`, ""),
    Hyperlink: `<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="000000"/><w:u w:val="none"/></w:rPr></w:style>`,
    FootnoteReference: `<w:style w:type="character" w:styleId="FootnoteReference"><w:name w:val="Footnote Reference"/><w:rPr><w:vertAlign w:val="superscript"/></w:rPr></w:style>`,
  };
  for (let level = 1; level <= 9; level++) styles[`Heading${level}`] = heading(level);

  for (const [id, style] of Object.entries(styles)) {
    const re = new RegExp(`<w:style [^>]*w:styleId="${id}"[^>]*>[\\s\\S]*?</w:style>`);
    xml = re.test(xml) ? xml.replace(re, style) : xml.replace("</w:styles>", style + "</w:styles>");
  }
  return xml;
}

// Header and footer with the page number, and the page setup.
function wordPages(dir, s) {
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const number = (align) => `<w:p><w:pPr><w:jc w:val="${align}"/></w:pPr>` +
    `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r>` +
    `<w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>`;
  const parts = [];        // [file, kind, rId, xml]
  let refs = "", extra = "";
  if (s.layout === "paper") {
    // Top right; none on the title page, which counts as 0, so the text starts at 1.
    parts.push(["dk-header.xml", "header", "rIdDkHeader", `<w:hdr ${W}>${number("right")}</w:hdr>`]);
    refs += `<w:headerReference w:type="default" r:id="rIdDkHeader"/>`;
    if (s.titlePage) {
      parts.push(["dk-header-first.xml", "header", "rIdDkHeaderFirst", `<w:hdr ${W}><w:p/></w:hdr>`]);
      refs += `<w:headerReference w:type="first" r:id="rIdDkHeaderFirst"/>`;
      extra = `<w:pgNumType w:start="0"/><w:titlePg/>`;
    }
  } else {
    parts.push(["dk-footer.xml", "footer", "rIdDkFooter", `<w:ftr ${W}>${number("center")}</w:ftr>`]);
    refs += `<w:footerReference w:type="default" r:id="rIdDkFooter"/>`;
  }
  const word = path.join(dir, "word");
  let rels = fs.readFileSync(path.join(word, "_rels", "document.xml.rels"), "utf8");
  let types = fs.readFileSync(path.join(dir, "[Content_Types].xml"), "utf8");
  for (const [file, kind, id, xml] of parts) {
    fs.writeFileSync(path.join(word, file), `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${xml}`);
    rels = rels.replace("</Relationships>",
      `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${kind}" Target="${file}"/></Relationships>`);
    types = types.replace("</Types>",
      `<Override PartName="/word/${file}" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${kind}+xml"/></Types>`);
  }
  fs.writeFileSync(path.join(word, "_rels", "document.xml.rels"), rels);
  fs.writeFileSync(path.join(dir, "[Content_Types].xml"), types);

  const tw = (pt) => Math.round(pt * 20);
  const sect = `<w:sectPr>${refs}<w:pgSz w:w="12240" w:h="15840"/>` +
    `<w:pgMar w:top="${tw(s.marginY)}" w:right="${tw(s.marginX)}" w:bottom="${tw(s.marginY)}" w:left="${tw(s.marginX)}" w:header="720" w:footer="720" w:gutter="0"/>` +
    `${extra}</w:sectPr>`;
  const docPath = path.join(word, "document.xml");
  let doc = fs.readFileSync(docPath, "utf8").replace(/<w:sectPr[\s\S]*?<\/w:sectPr>/g, "");
  fs.writeFileSync(docPath, doc.replace("</w:body>", sect + "</w:body>"));
}

class DissertationKit extends Plugin {
  async onload() {
    this.settings = Object.assign({}, DEFAULTS, await this.loadData());

    this.registerView(VIEW_TYPE, (leaf) => new PreviewView(leaf, this));
    this.addRibbonIcon("book-open", "Open paper preview", () => this.openPreview());

    this.addCommand({ id: "open-preview", name: "Open paper preview", callback: () => this.openPreview() });
    this.addCommand({
      id: "set-compile-note",
      name: "Use this note as the paper to preview",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== "md") return false;
        if (!checking) {
          this.settings.compileNote = file.path;
          this.saveSettings();
          new Notice(`Previewing ${file.basename}`);
          this.refresh();
        }
        return true;
      },
    });
    this.addCommand({
      id: "follow-open-note",
      name: "Preview whichever paper the open note belongs to",
      callback: () => {
        this.settings.compileNote = "";
        this.saveSettings();
        this.refresh();
      },
    });
    this.addCommand({ id: "add-paper-properties", name: "Add paper properties to the manuscript", callback: () => this.addPaperProperties() });
    this.addCommand({ id: "preview-pages", name: "Preview as pages (the PDF)", callback: () => this.setMode("pages") });
    this.addCommand({ id: "preview-flow", name: "Preview as flowing text (HTML)", callback: () => this.setMode("flow") });
    this.addCommand({ id: "export-pdf", name: "Export paper as PDF", callback: () => this.exportCommand("pdf") });
    this.addCommand({ id: "export-docx", name: "Export paper as Word", callback: () => this.exportCommand("docx") });
    this.addCommand({ id: "install-templates", name: "Install templates into Pandoc GUI", callback: () => this.installTemplates() });

    this.addSettingTab(new KitSettings(this.app, this));

    // Re-render when a note in the paper (or the bibliography) is saved, or
    // when the open note belongs to another paper; otherwise opening a note
    // scrolls the preview to it.
    this.registerEvent(this.app.vault.on("modify", (file) => {
      for (const view of this.views()) view.onModify(file);
    }));
    this.registerEvent(this.app.workspace.on("file-open", (file) => {
      for (const view of this.views()) view.onFileOpen(file);
    }));
  }

  onunload() {}

  async saveSettings() { await this.saveData(this.settings); }

  views() {
    return this.app.workspace.getLeavesOfType(VIEW_TYPE).map((l) => l.view).filter((v) => v instanceof PreviewView);
  }

  refresh() { for (const view of this.views()) view.schedule(0); }

  setMode(mode) {
    this.settings.previewMode = mode;
    this.saveSettings();
    for (const view of this.views()) view.applyMode();
  }

  // Export from a command: through the preview pane if one is open (its status
  // line shows progress), else directly.
  async exportCommand(kind) {
    const view = this.views()[0];
    if (view) return view.exportAs(kind);
    const file = this.compileFile();
    if (!file) return new Notice("Open a note that is part of a paper first.");
    new Notice(`Exporting ${file.basename}…`);
    try { new Notice(`Saved ${path.basename(await this.exportPaper(file, kind))}`); }
    catch (e) { new Notice("Export failed: " + e.message, 15000); }
  }

  // Add the paper properties the compile note lacks, with their default
  // values; what is there already is left alone.
  async addPaperProperties() {
    const active = this.app.workspace.getActiveFile();
    const file = this.compileFile() || (active && active.extension === "md" ? active : null);
    if (!file) return new Notice("Open the manuscript (the note that embeds the paper's notes) first.");
    let added = [], missing = [];
    await this.app.fileManager.processFrontMatter(file, (fm) => {
      for (const [key, value] of Object.entries(PAPER_PROPERTIES)) {
        if (fm[key] === undefined) { fm[key] = JSON.parse(JSON.stringify(value)); added.push(key); }
      }
      missing = ["title", "author"].filter((k) => !fm[k]);
    });
    const note = missing.length ? ` Add ${missing.join(" and ")} yourself.` : "";
    new Notice(added.length
      ? `Added ${added.length} propert${added.length === 1 ? "y" : "ies"} to ${file.basename}: ${added.join(", ")}.${note}`
      : `${file.basename} already has all the paper properties.${note}`, 8000);
  }

  async openPreview() {
    let leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (!leaf) {
      leaf = this.app.workspace.getRightLeaf(false);
      await leaf.setViewState({ type: VIEW_TYPE, active: true });
    }
    this.app.workspace.revealLeaf(leaf);
  }

  // ---------------------------------------------------------------- paths

  vaultDir() {
    const a = this.app.vault.adapter;
    return a instanceof FileSystemAdapter ? a.getBasePath() : null;
  }
  abs(vaultPath) { return path.join(this.vaultDir(), vaultPath); }
  kitDir() { return this.abs(this.manifest.dir); }
  // Pandoc GUI's filters, shipped in this plugin's pandoc-gui folder (MIT).
  guiFilters() {
    const dir = path.join(this.kitDir(), "pandoc-gui");
    return fs.existsSync(path.join(dir, "embeds.lua")) ? dir : null;
  }
  fromFormat() {
    return this.app.vault.getConfig && this.app.vault.getConfig("useMarkdownLinks")
      ? "markdown" : "markdown+wikilinks_title_after_pipe";
  }

  // ---------------------------------------------------------------- which paper

  embedsOf(file) {
    const cache = this.app.metadataCache.getFileCache(file);
    return (cache && cache.embeds) || [];
  }
  embedTarget(embed, from) {
    const linkpath = embed.link.split("#")[0];
    if (linkpath === "") return from;                 // ![[#Heading]]
    return this.app.metadataCache.getFirstLinkpathDest(linkpath, from.path);
  }

  // The paper to show: the chosen compile note, or else the open note if it
  // embeds notes, or else the outermost note that embeds the open one.
  compileFile() {
    if (this.settings.compileNote) {
      const f = this.app.vault.getAbstractFileByPath(this.settings.compileNote);
      return f instanceof TFile ? f : null;
    }
    let file = this.app.workspace.getActiveFile();
    if (!file || file.extension !== "md") return null;
    const seen = new Set([file.path]);
    for (let i = 0; i < MAX_DEPTH; i++) {
      const parent = this.embeddedBy(file);
      if (!parent || seen.has(parent.path)) break;
      seen.add(parent.path);
      file = parent;
    }
    return this.embedsOf(file).length ? file : null;
  }
  embeddedBy(file) {
    const links = this.app.metadataCache.resolvedLinks;
    for (const source in links) {
      if (!links[source][file.path]) continue;
      const parent = this.app.vault.getAbstractFileByPath(source);
      if (!(parent instanceof TFile)) continue;
      if (this.embedsOf(parent).some((e) => { const t = this.embedTarget(e, parent); return t && t.path === file.path; }))
        return parent;
    }
    return null;
  }

  // Every embed in the paper, however deep: the lines of Pandoc GUI's embeds
  // file, and the notes the preview depends on.
  collect(file) {
    const lines = new Map(), deps = new Set([file.path]), dirs = new Set(), targets = new Map(), missing = [];
    const walk = (f, depth, chain) => {
      if (depth > MAX_DEPTH) return;
      for (const e of this.embedsOf(f)) {
        const t = this.embedTarget(e, f);
        if (!t) {
          // Not a file Obsidian knows: it would come out as a broken image.
          if (!/\.(png|jpe?g|gif|svg|webp|bmp|tiff?|pdf)$/i.test(e.link.split("#")[0])) missing.push(`![[${e.link}]]  in ${f.basename}: Obsidian can't find this note`);
          continue;
        }
        if (t.extension !== "md") continue;
        const abs = this.abs(t.path);
        // The link as Obsidian reports it, and as the note wrote it, in both
        // Unicode forms (macOS file names are often decomposed): the filter
        // matches on the text pandoc reads, which must be one of these.
        const written = String(e.original || "").replace(/^!\[\[/, "").replace(/\]\]$/, "").split(/\\?\|/)[0];
        for (const k of [e.link, written]) {
          if (!k) continue;
          for (const v of [k, k.trim(), k.normalize("NFC"), k.normalize("NFD")]) lines.set(v, abs);
        }
        targets.set(t.path, abs);
        deps.add(t.path);
        dirs.add(path.dirname(abs));
        if (!chain.has(t.path)) walk(t, depth + 1, new Set([...chain, t.path]));
      }
    };
    walk(file, 0, new Set([file.path]));
    return { lines, deps, dirs, targets, missing };
  }

  // ---------------------------------------------------------------- render

  // What both views share: the marked copies of the notes, the embeds file
  // pointing at them, and the start of the pandoc command.
  // mark: false for an export, which reads the notes themselves.
  prepare(file, { mark = true } = {}) {
    const guiDir = this.guiFilters();
    if (!guiDir) throw new Error("The plugin's pandoc-gui folder is missing (its embed filter brings the notes into the paper). Reinstall Dissertation Kit.");
    const vault = this.vaultDir(), kit = this.kitDir();
    const { lines, deps, dirs, targets, missing } = this.collect(file);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dissertation-kit-"));

    // The embed filter reads copies of the notes, each marked where it starts
    // (markNote), so the preview can scroll to the note that is open. Images
    // still resolve from the notes' own folders (--resource-path below).
    const ids = new Map(), copies = new Map();
    fs.mkdirSync(path.join(tmp, "notes"));
    let n = 0;
    for (const [vaultPath, abs] of mark ? targets : []) {
      const id = `dk-note-${++n}`;
      const copy = path.join(tmp, "notes", `${n}-${path.basename(abs)}`);
      try {
        fs.writeFileSync(copy, markNote(fs.readFileSync(abs, "utf8"), id));
        ids.set(vaultPath, id);
        copies.set(abs, copy);
      } catch (e) { /* unreadable: the original is used, unmarked */ }
    }
    const embedsFile = path.join(tmp, "embeds");
    fs.writeFileSync(embedsFile, [...lines].map(([l, p]) => `${escape(l)}\t${escape(copies.get(p) || p)}`).join("\n") + "\n");

    const from = this.fromFormat();
    const abs = this.abs(file.path);
    const bib = this.abs(this.settings.bibliography);
    // Pandoc GUI's own pieces, as its built-in templates have them.
    const head = [
      "-f", from,
      `--resource-path=${path.dirname(abs)}`, `--resource-path=${vault}`,
      ...[...dirs].map((d) => `--resource-path=${d}`),
      `--lua-filter=${path.join(guiDir, "wikilink_images.lua")}`,
      `--lua-filter=${path.join(guiDir, "math_block.lua")}`,
    ];
    const embeds = [`--lua-filter=${path.join(guiDir, "embeds.lua")}`, "-f", `${from}+mark`];
    const cites = [
      `--lua-filter=${path.join(kit, "obsidian-comments.lua")}`,    // after embeds.lua
      `--lua-filter=${path.join(kit, "numbered-links.lua")}`,
      `--lua-filter=${path.join(kit, "parenthetical-citations.lua")}`,
      `--lua-filter=${path.join(kit, "note-numbers.lua")}`,         // just before citeproc
      "--citeproc",
      ...(fs.existsSync(bib) ? [`--bibliography=${bib}`] : []),
      `--csl=${path.join(kit, CSL)}`,
    ];
    const env = Object.assign({}, process.env, {
      OBSIDIAN_EMBEDS_FILE: escape(embedsFile),
      PATH: `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH || ""}`,
    });
    return { tmp, ids, deps, abs, kit, guiDir, head, embeds, cites, env, missing };
  }

  pandoc(args, p) {
    return run(this.settings.pandocPath || "pandoc", args, { cwd: path.dirname(p.abs), env: p.env })
      .then((res) => {
        // Embeds the filter could not write in (embeds.lua says which).
        for (const m of res.stderr.matchAll(/^dissertation-kit: embed not written in: (.*)$/gm)) {
          const line = `![[${m[1]}]]  Obsidian finds this note, but the preview couldn't read it in`;
          if (p.missing && !p.missing.some((x) => x.startsWith(`![[${m[1]}]]`))) p.missing.push(line);
        }
        return res;
      })
      .catch((err) => {
        throw new Error(err.code === "ENOENT"
          ? "pandoc was not found. Install it (brew install pandoc), or set its path in the plugin's settings."
          : (err.stderr || err.message));
      });
  }

  typst(args, p) {
    return run(this.settings.typstPath || "typst", args, { cwd: p.tmp, env: p.env })
      .catch((err) => {
        throw new Error(err.code === "ENOENT"
          ? "Typst was not found, which the Pages view needs. Install it (brew install typst), set its path in the plugin's settings, or switch the preview to Flow."
          : (err.stderr || err.message));
      });
  }

  // Render the paper for one view. Resolves
  //   flow:  { html, deps, anchors: path -> anchor id, ms }
  //   pages: { pdf, deps, anchors: path -> { page, y (pt) }, ms }
  //   or     { error, deps }
  async render(file, mode) {
    const started = Date.now();
    let p;
    try {
      p = this.prepare(file);
      const extra = { deps: p.deps, missing: p.missing, ms: Date.now() - started };
      if (mode === "pages") return Object.assign(await this.renderPages(file, p), extra, { ms: Date.now() - started });
      return Object.assign(await this.renderFlow(file, p), extra, { ms: Date.now() - started });
    } catch (e) {
      return { error: e.message, deps: p && p.deps };
    } finally {
      if (p) fs.rm(p.tmp, { recursive: true, force: true }, () => {});
    }
  }

  // Flow: the HTML template's command, to stdout.
  async renderFlow(file, p) {
    const { stdout } = await this.pandoc([
      ...p.head,
      "--embed-resources", "--standalone", "-V", `pagetitle=${file.basename}`, "-t", "html",
      ...p.embeds,
      `--metadata-file=${path.join(p.kit, "html-style.yaml")}`,
      ...p.cites,
      `--lua-filter=${path.join(p.kit, "chapter-notes.lua")}`,
      `--lua-filter=${path.join(p.kit, "page-view.lua")}`,
      `--css=${path.join(p.kit, "page-view.css")}`,
      p.abs,
    ], p);
    return { html: stdout, anchors: p.ids };
  }

  // Pages: the PDF template's command, written out as Typst; then Typst makes
  // the PDF and, at the same time, reports where each note's marker landed.
  async renderPages(file, p) {
    const typ = path.join(p.tmp, "paper.typ"), pdf = path.join(p.tmp, "paper.pdf");
    await this.pandoc([
      ...p.head,
      "-s", "-t", "typst",
      ...p.embeds,
      `--metadata-file=${path.join(p.kit, "typst-style.yaml")}`,
      `--include-in-header=${path.join(p.kit, "typst-style.typ")}`,
      ...p.cites,
      `--lua-filter=${path.join(p.kit, "typst-layout.lua")}`,
      `--lua-filter=${path.join(p.kit, "typst-anchors.lua")}`,
      `--extract-media=${path.join(p.tmp, "media")}`,       // images, where Typst can read them
      "-o", typ,
      p.abs,
    ], p);
    const root = path.parse(p.tmp).root;
    const [, marks] = await Promise.all([
      this.typst(["compile", "--root", root, typ, pdf], p),
      this.typst(["eval", "--root", root, "--in", typ, "query(<dk-note>).map(it => it.value)"], p)
        .then(({ stdout }) => JSON.parse(stdout))
        .catch(() => []),                                  // no markers: no scrolling, still pages
    ]);
    const byId = new Map(marks.map((m) => [m.id, m]));
    const anchors = new Map();
    for (const [vaultPath, id] of p.ids) if (byId.has(id)) anchors.set(vaultPath, byId.get(id));
    return { pdf: new Uint8Array(fs.readFileSync(pdf)), anchors };
  }

  // ---------------------------------------------------------------- export

  // The Word template for a paper (see wordStyles), written to `out`.
  async buildWordTemplate(frontmatter, out, env) {
    const s = wordSettings(frontmatter);
    const work = fs.mkdtempSync(path.join(os.tmpdir(), "dissertation-kit-docx-"));
    try {
      const base = path.join(work, "default.docx"), dir = path.join(work, "x");
      await run(this.settings.pandocPath || "pandoc", ["-o", base, "--print-default-data-file", "reference.docx"], { env });
      await run("/usr/bin/unzip", ["-q", base, "-d", dir]);
      const stylesPath = path.join(dir, "word", "styles.xml");
      fs.writeFileSync(stylesPath, wordStyles(fs.readFileSync(stylesPath, "utf8"), s));
      wordPages(dir, s);
      fs.rmSync(out, { force: true });
      await run("/usr/bin/zip", ["-X", "-r", "-q", out, "."], { cwd: dir });
      return out;
    } finally {
      fs.rm(work, { recursive: true, force: true }, () => {});
    }
  }

  frontmatter(file) {
    return (this.app.metadataCache.getFileCache(file) || {}).frontmatter || {};
  }

  // The exported file's name: the paper's title (the compile note's `title:`),
  // without Markdown marks or characters a file name can't have; else the
  // compile note's own name.
  exportName(file) {
    const fm = (this.app.metadataCache.getFileCache(file) || {}).frontmatter || {};
    const title = typeof fm.title === "string" ? fm.title : "";
    const name = title
      .replace(/[*_`]/g, "")                 // *italics*, **bold**, `code`
      .replace(/\s*:\s*/g, " - ")             // Title: Subtitle -> Title - Subtitle
      .replace(/[\\/:?"<>|#^\[\]]/g, " ")   // not allowed, or awkward in Obsidian
      .replace(/\s+/g, " ").trim()
      .replace(/^\.+/, "")
      .slice(0, 120).trim();
    return name || file.basename;
  }

  // Export the paper as the Pandoc GUI templates do (same commands), saved
  // next to the compile note under its name, then opened. Resolves the path.
  async exportPaper(file, kind) {
    let p;
    try {
      p = this.prepare(file, { mark: false });
      const ext = kind === "pdf" ? ".pdf" : ".docx";
      const out = path.join(path.dirname(p.abs), this.exportName(file) + ext);
      const args = kind === "pdf" ? [
        ...p.head,
        "-s", "-t", "typst",
        ...p.embeds,
        `--metadata-file=${path.join(p.kit, "typst-style.yaml")}`,
        `--include-in-header=${path.join(p.kit, "typst-style.typ")}`,
        ...p.cites,
        `--lua-filter=${path.join(p.kit, "typst-layout.lua")}`,
        `--pdf-engine=${this.settings.typstPath || "typst"}`,
        "-o", out, p.abs,
      ] : [
        ...p.head,
        "-t", "docx",
        `--reference-doc=${await this.buildWordTemplate(this.frontmatter(file), path.join(p.tmp, "reference.docx"), p.env)}`,
        ...p.embeds,
        `--lua-filter=${path.join(p.guiDir, "figures.lua")}`,
        `--lua-filter=${path.join(p.guiDir, "table-styles.lua")}`,
        ...p.cites,
        `--lua-filter=${path.join(p.kit, "docx-layout.lua")}`,
        "-o", out, p.abs,
      ];
      await this.pandoc(args, p);
      require("electron").shell.openPath(out);
      return out;
    } finally {
      if (p) fs.rm(p.tmp, { recursive: true, force: true }, () => {});
    }
  }

  // ---------------------------------------------------------------- templates

  async installTemplates() {
    const adapter = this.app.vault.adapter;
    const dataPath = `${this.app.vault.configDir}/plugins/${GUI_ID}/data.json`;
    if (!(await adapter.exists(dataPath))) {
      new Notice("Turn on Pandoc GUI once first, so it writes its settings; then install again.");
      return;
    }
    const kit = "${vaultDir}/" + this.manifest.dir;
    const lua = kit + "/pandoc-gui";            // the filters this plugin ships, not Pandoc GUI's own copies
    const bib = "${vaultDir}/" + this.settings.bibliography;

    // Pandoc GUI's own pieces, as its built-in Html and PDF (Typst) templates have them.
    const resources = '--resource-path="${currentDir}" --resource-path="${attachmentFolderPath}" --resource-path="${vaultDir}" ${ embedDirs ? `--resource-path="${embedDirs}"` : ` ` }' +
      ` --lua-filter="${lua}/wikilink_images.lua" --lua-filter="${lua}/math_block.lua"`;
    const embeds = `--lua-filter="${lua}/embeds.lua" -f \${fromFormat}+mark`;
    const cites = `--lua-filter="${kit}/obsidian-comments.lua" --lua-filter="${kit}/numbered-links.lua" --lua-filter="${kit}/parenthetical-citations.lua" --lua-filter="${kit}/note-numbers.lua" --citeproc --bibliography="${bib}" --csl="${kit}/${CSL}"`;
    const templates = [
      {
        name: "Dissertation (HTML)", type: "pandoc", extension: ".html",
        arguments: '-f ${fromFormat} ' + resources + ' --embed-resources --standalone -V pagetitle="${currentFileName}" -s -o "${outputPath}" -t html',
        customArguments: `${embeds} --metadata-file="${kit}/html-style.yaml" ${cites} --lua-filter="${kit}/chapter-notes.lua" --lua-filter="${kit}/page-view.lua" --css="${kit}/page-view.css"`,
      },
      {
        name: "Dissertation (PDF, Typst)", type: "pandoc", extension: ".pdf",
        arguments: '-f ${fromFormat} ' + resources + ' -s -o "${outputPath}" -t typst',
        customArguments: `--pdf-engine=typst ${embeds} --metadata-file="${kit}/typst-style.yaml" --include-in-header="${kit}/typst-style.typ" ${cites} --lua-filter="${kit}/typst-layout.lua"`,
      },
      {
        // Real Word footnotes; figure and table styling as Pandoc GUI's Word template.
        name: "Dissertation (Word)", type: "pandoc", extension: ".docx",
        arguments: '-f ${fromFormat} ' + resources + ' -o "${outputPath}" -t docx',
        // The template made with the default properties (paper, Times New Roman, 12pt,
        // double-spaced): Pandoc GUI can't make one per paper as the plugin's own export does.
        customArguments: `--reference-doc="${kit}/reference.docx" ${embeds} --lua-filter="${lua}/figures.lua" --lua-filter="${lua}/table-styles.lua" ${cites} --lua-filter="${kit}/docx-layout.lua"`,
      },
    ];

    // Pandoc GUI keeps its settings in memory and may save them over the file,
    // so it is turned off while the file changes and back on after.
    try {
      await this.buildWordTemplate({ title: "x" }, path.join(this.kitDir(), "reference.docx"),
        Object.assign({}, process.env, { PATH: `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH || ""}` }));
    } catch (e) {
      console.error(e);
      new Notice("Could not make the Word template: " + e.message);
    }
    const plugins = this.app.plugins;
    const wasOn = plugins && plugins.enabledPlugins && plugins.enabledPlugins.has(GUI_ID);
    try {
      if (wasOn) await plugins.disablePlugin(GUI_ID);
      const data = JSON.parse(await adapter.read(dataPath));
      const names = new Set(templates.map((t) => t.name));
      data.items = (data.items || []).filter((i) => !names.has(i.name)).concat(templates);
      await adapter.write(dataPath, JSON.stringify(data, null, 2));
      new Notice("Installed the Dissertation templates into Pandoc GUI.");
    } catch (e) {
      console.error(e);
      new Notice("Could not install the templates: " + e.message);
    } finally {
      if (wasOn) await plugins.enablePlugin(GUI_ID);
    }
  }
}

class PreviewView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.deps = new Set();
    this.anchors = new Map();   // note path -> flow: anchor id; pages: { page, y }
    this.shown = null;          // path of the paper on show
    this.shownMode = null;      // and the view it was rendered for
    this.jumpTo = null;         // note to scroll to once the paper is shown
    this.timer = null;
    this.running = false;
    this.again = false;
    // Pages
    this.pdfjs = null;
    this.pdfDoc = null;
    this.pdfPages = [];
    this.pageEls = [];
    this.scale = 1;             // px per pt
    this.pdfGen = 0;
  }
  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return "Paper preview"; }
  getIcon() { return "book-open"; }

  mode() { return this.plugin.settings.previewMode === "flow" ? "flow" : "pages"; }

  async onOpen() {
    const root = this.contentEl;
    root.empty();
    root.addClass("dk-preview");

    const bar = root.createDiv({ cls: "dk-status" });
    this.status = bar.createDiv({ cls: "dk-status-text" });
    const modes = bar.createDiv({ cls: "dk-modes" });
    this.modeButtons = {
      pages: modes.createEl("button", { text: "Pages", attr: { "aria-label": "The PDF's pages" } }),
      flow: modes.createEl("button", { text: "Flow", attr: { "aria-label": "Flowing text, a sheet per chapter" } }),
    };
    this.modeButtons.pages.addEventListener("click", () => this.plugin.setMode("pages"));
    this.modeButtons.flow.addEventListener("click", () => this.plugin.setMode("flow"));
    const exp = bar.createEl("button", { cls: "dk-export clickable-icon", attr: { "aria-label": "Export the paper" } });
    setIcon(exp, "download");
    exp.addEventListener("click", (e) => {
      const menu = new Menu();
      menu.addItem((i) => i.setTitle("Export as PDF").setIcon("file-text").onClick(() => this.exportAs("pdf")));
      menu.addItem((i) => i.setTitle("Export as Word (.docx)").setIcon("file-type").onClick(() => this.exportAs("docx")));
      menu.showAtMouseEvent(e);
    });

    this.errorEl = root.createEl("pre", { cls: "dk-error" });
    this.errorEl.hide();

    // The paper is shown at its full height inside a scrolling pane, rather
    // than scrolling inside a frame: while a pane is being resized, Obsidian
    // stops frames from receiving the mouse (body.is-grabbing iframe
    // { pointer-events: none }), and a frame that scrolls itself could be left
    // unscrollable. The pane scrolls either way, and keeps its place when the
    // paper is re-rendered.
    this.scroller = root.createDiv({ cls: "dk-scroll" });
    this.frame = this.scroller.createEl("iframe", { cls: "dk-frame", attr: { sandbox: "allow-same-origin allow-popups", scrolling: "no" } });
    this.frame.addEventListener("load", () => this.onFrameLoad());
    this.pagesEl = this.scroller.createDiv({ cls: "dk-pages" });

    // The pane changing width: Flow text reflows (the frame's height follows);
    // Pages are redrawn to the new width.
    let lastWidth = 0, relayout = null;
    this.resizer = new ResizeObserver(() => {
      if (this.mode() === "flow") return this.fit();
      const w = this.scroller.clientWidth;
      if (w === lastWidth) return;
      lastWidth = w;
      clearTimeout(relayout);
      relayout = setTimeout(() => this.layoutPages(), 120);
    });
    this.resizer.observe(this.scroller);

    // Pages are drawn as they come near the screen.
    this.pageWatcher = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) this.drawPage(Number(e.target.dataset.index));
    }, { root: this.scroller, rootMargin: "1200px 0px" });

    this.applyMode();
  }

  async onClose() {
    clearTimeout(this.timer);
    if (this.resizer) this.resizer.disconnect();
    if (this.pageWatcher) this.pageWatcher.disconnect();
    if (this.pdfDoc) this.pdfDoc.destroy();
  }

  // Show the chosen view, and render the paper for it.
  applyMode() {
    const mode = this.mode();
    this.modeButtons.pages.toggleClass("is-active", mode === "pages");
    this.modeButtons.flow.toggleClass("is-active", mode === "flow");
    this.frame.toggle(mode === "flow");
    this.pagesEl.toggle(mode === "pages");
    if (this.shownMode !== mode) {
      this.jumpTo = this.app.workspace.getActiveFile();
      this.schedule(0);
    }
  }

  onModify(file) {
    const bib = this.plugin.settings.bibliography;
    if (this.deps.has(file.path) || file.path === bib) this.schedule(DEBOUNCE_MS);
  }

  // Another note opened: scroll to it, or show its paper if that changed.
  onFileOpen(file) {
    if (!file || file.extension !== "md") return;
    const paper = this.plugin.compileFile();
    if (paper && paper.path === this.shown && this.shownMode === this.mode() && !this.running) {
      this.scrollToNote(file, true);
    } else {
      this.jumpTo = file;
      this.schedule(0);
    }
  }

  schedule(ms) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.update(), ms);
  }

  async update() {
    if (this.running) { this.again = true; return; }
    const file = this.plugin.compileFile();
    if (!file) {
      this.setStatus("Open a note that is part of a paper (a note embedded in a compile note), or choose one with “Use this note as the paper to preview”.");
      return;
    }
    const mode = this.mode();
    this.running = true;
    this.setStatus(`${file.basename} · rendering…`);
    const result = await this.plugin.render(file, mode);
    if (result.deps) this.deps = result.deps;

    if (result.error) {
      this.running = false;
      this.setStatus(`${file.basename} · failed`);
      this.errorEl.setText(result.error.trim());
      this.errorEl.show();
    } else {
      if (result.missing && result.missing.length) {
        // Shown above the paper, which is drawn all the same.
        this.errorEl.setText("Some embedded notes are left out of the preview:\n" + result.missing.map((m) => "  " + m).join("\n"));
        this.errorEl.show();
      } else this.errorEl.hide();
      if (this.shown !== file.path && !this.jumpTo) this.jumpTo = this.app.workspace.getActiveFile();
      this.anchors = result.anchors || new Map();
      this.shown = file.path;
      this.shownMode = mode;
      if (mode === "pages") {
        await this.showPdf(result.pdf);
        this.running = false;
        this.jump();
      } else {
        this.running = false;
        this.frame.srcdoc = result.html;       // jumps once loaded (onFrameLoad)
      }
      const time = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
      const pages = mode === "pages" ? ` · ${this.pdfPages.length} pages` : "";
      this.setStatus(`${file.basename}${pages} · ${time} · ${(result.ms / 1000).toFixed(1)} s`);
    }
    if (this.again) { this.again = false; this.schedule(0); }
  }

  async exportAs(kind) {
    const file = this.plugin.compileFile();
    if (!file) return new Notice("Open a note that is part of a paper first.");
    const label = kind === "pdf" ? "PDF" : "Word";
    const before = this.status.getText();
    this.setStatus(`${file.basename} · exporting ${label}…`);
    try {
      const out = await this.plugin.exportPaper(file, kind);
      new Notice(`Saved “${path.basename(out)}” next to ${file.basename}`);
      this.setStatus(before);
    } catch (e) {
      this.setStatus(`${file.basename} · ${label} export failed`);
      this.errorEl.setText(e.message.trim());
      this.errorEl.show();
    }
  }

  jump() {
    if (!this.jumpTo) return;
    const file = this.jumpTo;
    this.jumpTo = null;
    this.scrollToNote(file, false);
  }

  scrollToNote(file, smooth) {
    const behavior = smooth ? "smooth" : "auto";
    if (file.path === this.shown) {                       // the compile note: the top
      this.scroller.scrollTo({ top: 0, behavior });
      return;
    }
    const top = this.mode() === "pages" ? this.noteTopPages(file) : this.noteTopFlow(file);
    if (top !== null) this.scroller.scrollTo({ top: Math.max(0, top), behavior });
  }

  setStatus(text) { if (this.status) this.status.setText(text); }

  // ---------------------------------------------------------------- Flow

  onFrameLoad() {
    const doc = this.frame.contentDocument;
    if (!doc || !doc.body) return;
    doc.documentElement.style.overflow = "hidden";
    this.fit();
    if (doc.fonts) doc.fonts.ready.then(() => { this.fit(); this.jump(); });
    else this.jump();
    // The frame does not scroll, so its links are followed here: links
    // within the page (footnotes, chapters) scroll the pane; links out of it
    // open in the browser instead of replacing the preview.
    doc.addEventListener("click", (e) => {
      const a = e.target.closest && e.target.closest("a[href]");
      if (!a) return;
      const href = a.getAttribute("href");
      e.preventDefault();
      if (href.startsWith("#")) {
        const target = doc.getElementById(decodeURIComponent(href.slice(1)));
        if (target) {
          const top = this.frame.offsetTop + target.getBoundingClientRect().top - 24;
          this.scroller.scrollTo({ top, behavior: "smooth" });
        }
      } else if (/^(https?|mailto):/i.test(href)) {
        window.open(href, "_blank");
      }
    });
  }

  // Make the frame exactly as tall as the page inside it.
  fit() {
    const doc = this.frame && this.frame.contentDocument;
    if (!doc || !doc.body) return;
    const style = doc.defaultView.getComputedStyle(doc.body);
    const height = doc.body.getBoundingClientRect().height
      + parseFloat(style.marginTop || 0) + parseFloat(style.marginBottom || 0);
    this.frame.style.height = `${Math.ceil(height) + 1}px`;
  }

  noteTopFlow(file) {
    const doc = this.frame && this.frame.contentDocument;
    const id = this.anchors.get(file.path);
    const mark = doc && typeof id === "string" && doc.getElementById(id);
    if (!mark) return null;
    // A note that starts with an embed has its anchor on an empty line of its
    // own: what it shows is whatever comes next, maybe the next chapter's sheet.
    let at = mark;
    const line = mark.parentElement;
    if (line && line.tagName === "P" && line.textContent.trim() === "") {
      const page = line.closest(".page");
      at = line.nextElementSibling || (page && page.nextElementSibling) || line;
    }
    // A chapter's heading opens its sheet: show the whole sheet from the top.
    const heading = at.closest("h1, h2, h3, h4, h5, h6");
    const sheet = at.classList.contains("page") ? at : at.closest(".page");
    const el = sheet && (sheet === at || (heading && sheet.firstElementChild === heading))
      ? sheet
      : (heading || (at === mark ? mark.parentElement : at) || mark);
    return this.frame.offsetTop + el.getBoundingClientRect().top - 16;
  }

  // ---------------------------------------------------------------- Pages

  // Load a new PDF and put its pages in place of the old ones, keeping the
  // reader where they were.
  async showPdf(bytes) {
    const gen = ++this.pdfGen;
    if (!this.pdfjs) this.pdfjs = await loadPdfJs();
    const doc = await this.pdfjs.getDocument({ data: bytes }).promise;
    const pages = await Promise.all(Array.from({ length: doc.numPages }, (_, i) => doc.getPage(i + 1)));
    if (gen !== this.pdfGen) { doc.destroy(); return; }        // a newer render won
    const old = this.pdfDoc;
    this.pdfDoc = doc;
    this.pdfPages = pages;
    await this.layoutPages();
    if (old) old.destroy();
  }

  // Lay the pages out at the pane's width: empty sheets of the right size
  // first, then the ones on screen drawn before they are swapped in, so the
  // reader never sees a blank page flash past.
  async layoutPages() {
    const pages = this.pdfPages;
    if (!pages.length) return;
    const width = Math.max(100, this.scroller.clientWidth - 2 * PAGE_GAP);
    const first = pages[0].getViewport({ scale: 1 });
    const scale = Math.min(width / first.width, MAX_SCALE);

    // Where the reader is, as a share of the way down, so a new width keeps it.
    const oldHeight = this.pagesEl.scrollHeight || 1;
    const share = this.scroller.scrollTop / oldHeight;
    const sameScale = Math.abs(scale - this.scale) < 0.001 && this.pageEls.length;
    const oldTop = this.scroller.scrollTop;

    const box = createDiv({ cls: "dk-pages-inner" });
    const els = pages.map((page, i) => {
      const vp = page.getViewport({ scale });
      const el = box.createDiv({ cls: "dk-page" });
      el.style.width = `${vp.width}px`;
      el.style.height = `${vp.height}px`;
      el.dataset.index = String(i);
      return el;
    });

    // Which pages will be on screen after the swap: draw those now.
    const top = sameScale ? oldTop : share * (this.estimateHeight(els) || 1);
    const view = this.scroller.clientHeight;
    let y = PAGE_GAP;
    const visible = [];
    els.forEach((el, i) => {
      const h = parseFloat(el.style.height);
      if (y + h > top - 200 && y < top + view + 200) visible.push(i);
      y += h + PAGE_GAP;
    });
    this.scale = scale;
    this.pageEls = els;
    await Promise.all(visible.map((i) => this.drawPage(i)));
    if (els !== this.pageEls) return;                           // a newer layout won

    this.pageWatcher.disconnect();
    this.pagesEl.empty();
    this.pagesEl.appendChild(box);
    this.scroller.scrollTop = top;
    for (const el of els) this.pageWatcher.observe(el);
  }

  estimateHeight(els) {
    return els.reduce((sum, el) => sum + parseFloat(el.style.height) + PAGE_GAP, PAGE_GAP);
  }

  // Draw one page: the picture, and over it the invisible text layer that
  // lets the words be selected and copied.
  async drawPage(i) {
    const el = this.pageEls[i], page = this.pdfPages[i];
    if (!el || !page) return;
    const scale = this.scale;
    if (el.dataset.drawn === String(scale)) return;
    el.dataset.drawn = String(scale);
    const els = this.pageEls;

    const ratio = window.devicePixelRatio || 1;
    const vp = page.getViewport({ scale: scale * ratio });
    const canvas = createEl("canvas");
    canvas.width = Math.floor(vp.width);
    canvas.height = Math.floor(vp.height);
    try {
      await page.render({ canvasContext: canvas.getContext("2d"), viewport: vp }).promise;
    } catch (e) {
      console.error("Dissertation Kit: drawing page", i + 1, e);
      el.dataset.drawn = "";
      return;
    }
    if (els !== this.pageEls || el.dataset.drawn !== String(scale)) return;   // stale

    const text = createDiv({ cls: "textLayer" });
    text.style.setProperty("--scale-factor", String(scale));
    text.style.setProperty("--total-scale-factor", String(scale));
    try {
      if (this.pdfjs.TextLayer) {
        await new this.pdfjs.TextLayer({
          textContentSource: page.streamTextContent(),
          container: text,
          viewport: page.getViewport({ scale }),
        }).render();
      }
    } catch (e) { /* no text layer: the page still shows */ }

    el.empty();
    el.appendChild(canvas);
    el.appendChild(text);
  }

  // Where a note starts on the pages: its page, at the height Typst reported.
  // A note starting near the top of a page shows the whole page; one whose
  // marker sits at the very foot of a page (an embed on a line of its own,
  // before a new chapter) shows the next page.
  noteTopPages(file) {
    const mark = this.anchors.get(file.path);
    if (!mark || typeof mark !== "object") return null;
    let index = mark.page - 1;
    const page = this.pdfPages[index];
    if (!page) return null;
    const heightPt = page.getViewport({ scale: 1 }).height;
    let y = mark.y;
    if (y > heightPt - 80 && this.pageEls[index + 1]) { index += 1; y = 0; }
    const el = this.pageEls[index];
    const parent = this.pagesEl.firstElementChild;
    const offset = el.offsetTop - (parent ? parent.offsetTop : 0) + this.pagesEl.offsetTop;
    return y < 110 ? offset - PAGE_GAP / 2 : offset + y * this.scale - 24;
  }
}

class KitSettings extends PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); this.plugin = plugin; }
  display() {
    const el = this.containerEl, s = this.plugin.settings;
    el.empty();

    new Setting(el)
      .setName("Pandoc GUI templates")
      .setDesc("Adds the “Dissertation” HTML, PDF (Typst) and Word templates to Pandoc GUI, or updates them. Run again after changing the bibliography below.")
      .addButton((b) => b.setButtonText("Install templates").setCta().onClick(() => this.plugin.installTemplates()));

    new Setting(el)
      .setName("Bibliography")
      .setDesc("Path in the vault to the bibliography file (.json, .bib, .yaml).")
      .addText((t) => t.setValue(s.bibliography).onChange(async (v) => {
        s.bibliography = v.trim(); await this.plugin.saveSettings(); this.plugin.refresh();
      }));

    new Setting(el)
      .setName("Preview")
      .setDesc("Pages shows the PDF itself, page for page (needs Typst). Flow shows the HTML version: chapters on sheets, no page breaks; easier to read in a narrow pane.")
      .addDropdown((d) => d.addOption("pages", "Pages").addOption("flow", "Flow").setValue(s.previewMode)
        .onChange((v) => this.plugin.setMode(v)));

    new Setting(el)
      .setName("Paper to preview")
      .setDesc("Path in the vault to the compile note. Leave empty to preview whichever paper the open note belongs to.")
      .addText((t) => t.setPlaceholder("automatic").setValue(s.compileNote).onChange(async (v) => {
        s.compileNote = v.trim(); await this.plugin.saveSettings(); this.plugin.refresh();
      }));

    new Setting(el)
      .setName("Pandoc")
      .setDesc("Path to the pandoc program. Leave empty to find it in /opt/homebrew/bin, /usr/local/bin or the system path.")
      .addText((t) => t.setPlaceholder("pandoc").setValue(s.pandocPath).onChange(async (v) => {
        s.pandocPath = v.trim(); await this.plugin.saveSettings(); this.plugin.refresh();
      }));

    new Setting(el)
      .setName("Typst")
      .setDesc("Path to the typst program, for the Pages view. Leave empty to find it in /opt/homebrew/bin, /usr/local/bin or the system path.")
      .addText((t) => t.setPlaceholder("typst").setValue(s.typstPath).onChange(async (v) => {
        s.typstPath = v.trim(); await this.plugin.saveSettings(); this.plugin.refresh();
      }));
  }
}

module.exports = DissertationKit;
