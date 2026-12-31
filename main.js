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
       numbered-links.lua           [[03 - Method]] reads as "Method"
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
    const lines = new Map(), deps = new Set([file.path]), dirs = new Set(), targets = new Map();
    const walk = (f, depth, chain) => {
      if (depth > MAX_DEPTH) return;
      for (const e of this.embedsOf(f)) {
        const t = this.embedTarget(e, f);
        if (!t || t.extension !== "md") continue;
        const abs = this.abs(t.path);
        lines.set(e.link, abs);
        targets.set(t.path, abs);
        deps.add(t.path);
        dirs.add(path.dirname(abs));
        if (!chain.has(t.path)) walk(t, depth + 1, new Set([...chain, t.path]));
      }
    };
    walk(file, 0, new Set([file.path]));
    return { lines, deps, dirs, targets };
  }

  // ---------------------------------------------------------------- render

  // What both views share: the marked copies of the notes, the embeds file
  // pointing at them, and the start of the pandoc command.
  // mark: false for an export, which reads the notes themselves.
  prepare(file, { mark = true } = {}) {
    const guiDir = this.guiFilters();
    if (!guiDir) throw new Error("The plugin's pandoc-gui folder is missing (its embed filter brings the notes into the paper). Reinstall Dissertation Kit.");
    const vault = this.vaultDir(), kit = this.kitDir();
    const { lines, deps, dirs, targets } = this.collect(file);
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
      `--lua-filter=${path.join(kit, "numbered-links.lua")}`,       // after embeds.lua
      `--lua-filter=${path.join(kit, "parenthetical-citations.lua")}`,
      "--citeproc",
      ...(fs.existsSync(bib) ? [`--bibliography=${bib}`] : []),
      `--csl=${path.join(kit, CSL)}`,
    ];
    const env = Object.assign({}, process.env, {
      OBSIDIAN_EMBEDS_FILE: escape(embedsFile),
      PATH: `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH || ""}`,
    });
    return { tmp, ids, deps, abs, kit, guiDir, head, embeds, cites, env };
  }

  pandoc(args, p) {
    return run(this.settings.pandocPath || "pandoc", args, { cwd: path.dirname(p.abs), env: p.env })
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
      if (mode === "pages") return Object.assign(await this.renderPages(file, p), { deps: p.deps, ms: Date.now() - started });
      return Object.assign(await this.renderFlow(file, p), { deps: p.deps, ms: Date.now() - started });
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
        `--pdf-engine=${this.settings.typstPath || "typst"}`,
        "-o", out, p.abs,
      ] : [
        ...p.head,
        "-t", "docx",
        ...p.embeds,
        `--lua-filter=${path.join(p.guiDir, "figures.lua")}`,
        `--lua-filter=${path.join(p.guiDir, "table-styles.lua")}`,
        ...p.cites,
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
    const cites = `--lua-filter="${kit}/numbered-links.lua" --lua-filter="${kit}/parenthetical-citations.lua" --citeproc --bibliography="${bib}" --csl="${kit}/${CSL}"`;
    const templates = [
      {
        name: "Dissertation (HTML)", type: "pandoc", extension: ".html",
        arguments: '-f ${fromFormat} ' + resources + ' --embed-resources --standalone -V pagetitle="${currentFileName}" -s -o "${outputPath}" -t html',
        customArguments: `${embeds} --metadata-file="${kit}/html-style.yaml" ${cites} --lua-filter="${kit}/chapter-notes.lua" --lua-filter="${kit}/page-view.lua" --css="${kit}/page-view.css"`,
      },
      {
        name: "Dissertation (PDF, Typst)", type: "pandoc", extension: ".pdf",
        arguments: '-f ${fromFormat} ' + resources + ' -s -o "${outputPath}" -t typst',
        customArguments: `--pdf-engine=typst ${embeds} --metadata-file="${kit}/typst-style.yaml" --include-in-header="${kit}/typst-style.typ" ${cites}`,
      },
      {
        // Real Word footnotes; figure and table styling as Pandoc GUI's Word template.
        name: "Dissertation (Word)", type: "pandoc", extension: ".docx",
        arguments: '-f ${fromFormat} ' + resources + ' -o "${outputPath}" -t docx',
        customArguments: `${embeds} --lua-filter="${lua}/figures.lua" --lua-filter="${lua}/table-styles.lua" ${cites}`,
      },
    ];

    // Pandoc GUI keeps its settings in memory and may save them over the file,
    // so it is turned off while the file changes and back on after.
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
      this.errorEl.hide();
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
