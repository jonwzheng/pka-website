const form = document.getElementById("search-form");
const results = document.getElementById("results");
const searchButton = document.getElementById("search-button");
const identifierInput = document.getElementById("identifier");
const structureInput = document.getElementById("structure-text");
const editorStatus = document.getElementById("editor-status");
const solventButton = document.getElementById("solvent-button");
const labelButton = document.getElementById("label-button");
const pageSizeSelect = document.getElementById("page-size");
const toast = document.getElementById("toast");

const classFields = [
  { key: "main", level: "main", empty: "All acid centers", buttonId: "class-main-button", panelId: "class-main-panel" },
  { key: "l1", level: "l1", empty: "All compound classes", buttonId: "class-l1-button", panelId: "class-l1-panel" },
  { key: "l2", level: "l2", empty: "All of subclass 1", buttonId: "class-l2-button", panelId: "class-l2-panel" },
  { key: "l3", level: "l3", empty: "All of subclass 2", buttonId: "class-l3-button", panelId: "class-l3-panel" },
];

let classes = [];
let legend = [];
let ketcherReady = false;
let lastPayload = null;
let searchNote = "";
let searching = false;
let toastTimer = 0;
const structureStore = new Map();
let structureSeq = 0;
let openStructureItem = null;

const pooledUnlabeled = [
  ["DMF", "0.26", "OH", "0.24", "Carboxylic acid", "0.20"],
  ["DMF", "0.26", "OH", "0.24", "ArOH", "0.36"],
  ["DMSO", "0.29", "OH", "0.25", "Carboxylic acid", "0.24"],
  ["DMSO", "0.29", "OH", "0.25", "ArOH", "0.27"],
  ["DMSO", "0.29", "NH", "0.21", "Carboxamide", "0.18"],
  ["DMSO", "0.29", "NH", "0.21", "Sulfonamide", "0.17"],
  ["DMSO", "0.29", "NH", "0.21", "Aromatic amine", "0.27"],
  ["DMSO", "0.29", "CH", "0.33", "Monosubstituted methane", "0.57"],
  ["DMSO", "0.29", "CH", "0.33", "Disubstituted methane", "0.33"],
  ["DMSO", "0.29", "CH", "0.33", "Trisubstituted methane", "0.24"],
  ["DMSO", "0.29", "CH", "0.33", "Carbocyclic", "0.28"],
  ["MeCN", "0.35", "OH", "0.35", "Carboxylic acid", "0.38"],
  ["MeCN", "0.35", "OH", "0.35", "ArOH", "0.33"],
  ["MeCN", "0.35", "CH", "0.38", "Trisubstituted methane", "0.41"],
  ["Acetone", "0.46", "", "", "", ""],
];

const labelUncertainty = [
  ["DMSO", "The standard uncertainties are expected to be around 0.1", "The standard uncertainties are expected to be around 0.2", "The pKa values can be wrong by 2–3 units"],
  ["Acetonitrile", "The standard uncertainties are expected to be around 0.1 in the case of acids not undergoing homoconjugation, and around 0.2 for homoconjugating acids (for example carboxylic and sulfonic acids).", "The standard uncertainties are expected to be around 0.2 in the case of acids not undergoing homoconjugation, and around 0.4 for homoconjugating acids (for example carboxylic and sulfonic acids).", "The pKa values can be wrong by 2–3 units"],
  ["DMF", "The standard uncertainties are expected to be around 0.1", "The standard uncertainties are expected to be around 0.2", "The pKa values can be wrong by 2–3 units"],
  ["Pyridine", "2,4,6-Trinitrophenol is the only compound with a preferred pKa value in pyridine. The standard uncertainty of that value is expected to be around 0.2.", "The standard uncertainties are expected to be around 0.5. Most authors neglect ion pairing, so it is not clear how close a published value is to the acid dissociation reaction used in the compilation.", "The pKa values can be wrong by 2–3 units"],
  ["Acetone", "The standard uncertainties are expected to be around 0.2", "The standard uncertainties are expected to be around 0.4", "The pKa values can be wrong by 2–3 units"],
  ["Propylene carbonate", "There are no preferred pKa values in this solvent.", "The standard uncertainty relating only to consistency can be estimated as 0.4. If it is meant to cover the discrepancy between the two disagreeing pKa values of picric acid, it would be around 1.0.", "The pKa values can be wrong by 2–3 orders of magnitude"],
  ["THF", "There are no preferred pKa values in this solvent.", "Possible standard uncertainties are expected to be around 0.3 and refer only to consistency within a given scale.", "The pKa values can be wrong by 2–3 units"],
];

function prettyClass(value, level) {
  if (!value) return "";
  return String(value)
    .split(/(\s+\+\s+|\s+and\s+)/i)
    .map((part, index) => {
      if (index % 2 === 1) return part;
      let text = part.trim();
      if (!text) return "";
      if (level === "main") text = text.replace(/^\d+_/, "");
      else text = text.replace(/^[A-Z]_/, "");
      return text.replace(/_/g, " ");
    })
    .join("");
}

function unique(values) {
  const seen = new Set();
  const out = [];
  values.forEach((value) => {
    if (value && !seen.has(value)) {
      seen.add(value);
      out.push(value);
    }
  });
  return out;
}

function selectedValues(name) {
  return Array.from(document.querySelectorAll(`input[name="${name}"]:checked`)).map((box) => box.value);
}

function fillClassPanel(field, values, previous) {
  const panel = document.getElementById(field.panelId);
  const kept = new Set(previous.filter((value) => values.includes(value)));
  panel.replaceChildren();
  values.forEach((value) => {
    const label = document.createElement("label");
    const box = document.createElement("input");
    box.type = "checkbox";
    box.name = field.key;
    box.value = value;
    box.checked = kept.has(value);
    const text = document.createElement("span");
    text.textContent = prettyClass(value, field.level);
    label.title = value;
    label.append(box, text);
    panel.append(label);
  });
  updateClassButton(field);
}

function updateClassButton(field) {
  const button = document.getElementById(field.buttonId);
  const values = selectedValues(field.key);
  if (!values.length) {
    button.textContent = field.empty;
    return;
  }
  const names = values.map((value) => prettyClass(value, field.level));
  button.textContent = names.length <= 2 ? names.join(", ") : `${names.length} selected`;
}

function refreshClasses() {
  const selected = {
    main: selectedValues("main"),
    l1: selectedValues("l1"),
    l2: selectedValues("l2"),
    l3: selectedValues("l3"),
  };
  const l1rows = classes.filter((row) => !selected.main.length || selected.main.includes(row.main));
  const l2rows = l1rows.filter((row) => !selected.l1.length || selected.l1.includes(row.l1));
  const l3rows = l2rows.filter((row) => !selected.l2.length || selected.l2.includes(row.l2));
  fillClassPanel(classFields[0], unique(classes.map((row) => row.main)), selected.main);
  fillClassPanel(classFields[1], unique(l1rows.map((row) => row.l1)), selected.l1);
  fillClassPanel(classFields[2], unique(l2rows.map((row) => row.l2)), selected.l2);
  fillClassPanel(classFields[3], unique(l3rows.map((row) => row.l3)), selected.l3);
}

function updateSolventButton() {
  const selected = selectedValues("solvent");
  solventButton.textContent = selected.length ? selected.join(", ") : "All solvents";
}

function updateLabelButton() {
  const selected = selectedValues("label");
  if (!selected.length) {
    labelButton.textContent = "All values";
    return;
  }
  const names = { unlabeled: "Unlabeled", preferred: "Preferred", doubtful: "Doubtful", unreliable: "Unreliable" };
  labelButton.textContent = selected.map((value) => names[value] || value).join(", ");
}

function closeDropdowns() {
  document.querySelectorAll(".dropdown").forEach((root) => {
    const panel = root.querySelector(".dropdown-panel");
    const button = root.querySelector(".dropdown-button");
    if (!panel || !button) return;
    panel.hidden = true;
    button.setAttribute("aria-expanded", "false");
  });
}

function ketcherApi() {
  const frame = document.getElementById("ketcher-frame");
  if (!frame || !ketcherReady) return null;
  try {
    return frame.contentWindow.ketcher || null;
  } catch (err) {
    return null;
  }
}

function molfileHasAtoms(molfile) {
  if (!molfile) return false;
  const counts = molfile.split(/\r?\n/).find((line) => line.includes("V2000"));
  if (counts) {
    const atoms = parseInt(counts.slice(0, 3).trim(), 10);
    return Number.isFinite(atoms) && atoms > 0;
  }
  return /V3000/.test(molfile) && /BEGIN ATOM/.test(molfile);
}

async function readDrawing() {
  const ketcher = ketcherApi();
  if (!ketcher) return { smiles: "", molfile: "" };
  let smiles = "";
  let molfile = "";
  try {
    smiles = ((await ketcher.getSmiles()) || "").trim();
  } catch (err) {
    smiles = "";
  }
  try {
    molfile = (await ketcher.getMolfile()) || "";
  } catch (err) {
    molfile = "";
  }
  return { smiles, molfile };
}

async function collectPayload(page) {
  const drawing = await readDrawing();
  const typed = structureInput.value.trim();
  let structure = "";
  let format = "smiles";
  const drawn = molfileHasAtoms(drawing.molfile) || drawing.smiles;
  if (typed && typed !== drawing.smiles) {
    structure = typed;
    format = "smiles";
  } else if (drawn) {
    structure = drawing.molfile || drawing.smiles;
    format = drawing.molfile ? "mol" : "smiles";
    if (drawing.smiles) structureInput.value = drawing.smiles;
  }
  const match = form.querySelector('input[name="match"]:checked').value;
  return {
    identifier: identifierInput.value.trim(),
    structure,
    format,
    match,
    solvents: selectedValues("solvent"),
    labels: selectedValues("label"),
    main: selectedValues("main"),
    l1: selectedValues("l1"),
    l2: selectedValues("l2"),
    l3: selectedValues("l3"),
    page,
    page_size: Number(pageSizeSelect.value),
  };
}

function setBusy(busy) {
  searching = busy;
  searchButton.disabled = busy;
  searchButton.textContent = busy ? "Searching…" : "Search";
}

async function postSearch(payload, quiet = false) {
  const response = await fetch("api/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await response.json();
  if (!response.ok) {
    if (!quiet) showError(data.error || "The search could not be completed.");
    return null;
  }
  return data;
}

async function runSearch(payload, options = {}) {
  const allowFallback = options.fallback !== false;
  setBusy(true);
  results.replaceChildren(paragraph("Searching…", "hint"));
  try {
    if (allowFallback && payload.identifier && payload.structure) {
      const bothPayload = { ...payload, page: 1 };
      const both = await postSearch(bothPayload, true);
      if (both && both.total > 0) {
        searchNote = "Showing the intersection of the identifier and structure results.";
        lastPayload = bothPayload;
        renderResults(both, searchNote);
        return;
      }
      const identifierPayload = { ...payload, structure: "", page: 1 };
      const byIdentifier = await postSearch(identifierPayload);
      if (!byIdentifier) return;
      if (byIdentifier.total > 0) {
        searchNote = "Searching identifier (structure input ignored)";
        lastPayload = identifierPayload;
        renderResults(byIdentifier, searchNote);
        return;
      }
      const structurePayload = { ...payload, identifier: "", page: 1 };
      const byStructure = await postSearch(structurePayload);
      if (!byStructure) return;
      lastPayload = structurePayload;
      if (byStructure.total > 0) {
        searchNote = "No results found for the identifier.";
        renderResults(byStructure, searchNote);
        return;
      }
      searchNote = "";
      results.replaceChildren(paragraph("No results found for either Identifier or Structure.", "hint"));
      return;
    }
    const data = await postSearch(payload);
    if (!data) return;
    lastPayload = payload;
    renderResults(data, options.note || "");
  } catch (err) {
    showError("The search could not reach the server.");
  } finally {
    setBusy(false);
  }
}

function paragraph(text, className) {
  const node = document.createElement("p");
  node.className = className;
  node.textContent = text;
  return node;
}

function showError(message) {
  results.replaceChildren();
  results.append(paragraph(message, "error"));
}

function renderResults(data, note) {
  results.replaceChildren();
  if (note) results.append(paragraph(note, "hint"));
  const summary = document.createElement("div");
  summary.className = "summary";
  const tools = document.createElement("div");
  tools.className = "summary-tools";
  const count = document.createElement("p");
  const matchLabel = data.total === 1 ? "match" : "matches";
  const seconds = (data.elapsed_ms / 1000).toFixed(data.elapsed_ms < 1000 ? 2 : 1);
  count.textContent = data.total
    ? `${data.total} ${matchLabel} · page ${data.page} · ${seconds} s`
    : "No matches.";
  tools.append(count);
  if (data.total) tools.append(exportButton());
  summary.append(tools);
  if (data.total > data.page_size) summary.append(pager(data));
  results.append(summary);
  if (!data.results.length) return;
  results.append(resultsTable(data));
  if (data.total > data.page_size) {
    const bottom = document.createElement("div");
    bottom.className = "summary";
    bottom.append(pager(data));
    results.append(bottom);
  }
}

function exportButton() {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "secondary";
  button.textContent = "Export";
  button.addEventListener("click", () => {
    document.getElementById("export-status").textContent = "";
    document.getElementById("export-dialog").showModal();
  });
  return button;
}

function pager(data) {
  const pages = Math.max(1, Math.ceil(data.total / data.page_size));
  const bar = document.createElement("div");
  bar.className = "pager";
  const previous = document.createElement("button");
  previous.type = "button";
  previous.className = "secondary";
  previous.textContent = "Previous";
  previous.disabled = data.page <= 1;
  previous.addEventListener("click", () => changePage(data.page - 1));
  const next = document.createElement("button");
  next.type = "button";
  next.className = "secondary";
  next.textContent = "Next";
  next.disabled = data.page >= pages;
  next.addEventListener("click", () => changePage(data.page + 1));
  const label = document.createElement("span");
  label.textContent = `${data.page} / ${pages}`;
  bar.append(previous, label, next);
  return bar;
}

function changePage(page) {
  if (!lastPayload || searching) return;
  lastPayload = { ...lastPayload, page, page_size: Number(pageSizeSelect.value) };
  runSearch(lastPayload, { fallback: false, note: searchNote });
  results.scrollIntoView({ behavior: "smooth", block: "start" });
}

function resultsTable(data) {
  const scroll = document.createElement("div");
  scroll.className = "table-scroll";
  const table = document.createElement("table");
  table.className = "results-table";
  const columns = document.createElement("colgroup");
  ["28%", "18%", "10%", "11%", "14%", "19%"].forEach((width) => {
    const col = document.createElement("col");
    col.style.width = width;
    columns.append(col);
  });
  const head = document.createElement("thead");
  const headRow = document.createElement("tr");
  ["Structure", "Compound", "Solvent", "pKa", "Reference", "Comments"].forEach((label) => {
    const cell = document.createElement("th");
    cell.scope = "col";
    if (label === "pKa") {
      cell.append("p", italic("K"), subscript("a"));
      const info = document.createElement("button");
      info.type = "button";
      info.className = "icon-button";
      info.dataset.legend = "pka";
      info.setAttribute("aria-label", "Explain pKa labels and uncertainty");
      info.title = "Labels and uncertainty";
      info.textContent = "i";
      cell.append(info);
    } else if (label === "Comments") {
      cell.append(document.createTextNode("Comments"));
      const info = document.createElement("button");
      info.type = "button";
      info.className = "icon-button";
      info.dataset.legend = "comments";
      info.setAttribute("aria-label", "Explain comment abbreviations");
      info.title = "Abbreviations";
      info.textContent = "i";
      cell.append(info);
    } else {
      cell.textContent = label;
    }
    headRow.append(cell);
  });
  head.append(headRow);
  const body = document.createElement("tbody");
  data.results.forEach((group) => {
    const measurements = group.measurements.length ? group.measurements : [null];
    measurements.forEach((measurement, index) => {
      const row = document.createElement("tr");
      if (index === 0) {
        row.append(structureCell(group, measurements.length));
        row.append(compoundCell(group, measurements.length));
      }
      if (!measurement) {
        const blank = plainCell("—", 4);
        row.append(blank);
      } else {
        row.append(plainCell(measurement.solvent, 1, measurement.solvent_name));
        row.append(pkaCell(measurement));
        row.append(referenceCell(measurement.ref, data.references || {}));
        row.append(plainCell(measurement.comments || "—", 1, "", "comments"));
      }
      body.append(row);
    });
  });
  table.append(columns, head, body);
  scroll.append(table);
  return scroll;
}

function italic(text) {
  const node = document.createElement("i");
  node.textContent = text;
  return node;
}

function subscript(text) {
  const node = document.createElement("sub");
  node.textContent = text;
  return node;
}

function plainCell(text, colspan, title, className) {
  const cell = document.createElement("td");
  cell.textContent = text;
  if (colspan) cell.colSpan = colspan;
  if (title) cell.title = title;
  if (className) cell.className = className;
  return cell;
}

function rememberStructure(svg, name) {
  structureSeq += 1;
  const id = String(structureSeq);
  structureStore.set(id, { svg, name });
  return id;
}

function structureCell(group, span) {
  const cell = document.createElement("td");
  cell.rowSpan = span;
  cell.className = "structure-cell";
  const box = document.createElement("div");
  box.className = "structures";
  if (!group.structures.length) {
    box.textContent = "No structure in the table";
  }
  group.structures.forEach((structure) => {
    const figure = document.createElement("figure");
    figure.className = "mol";
    if (structure.status === "ok") {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "mol-open";
      button.dataset.structure = rememberStructure(structure.svg, group.compound);
      button.setAttribute("aria-label", "Enlarge the structure of " + group.compound);
      button.append(svgElement(structure.svg));
      const enlarge = document.createElement("span");
      enlarge.className = "enlarge-label";
      enlarge.textContent = "Enlarge";
      button.append(enlarge);
      figure.append(button);
    } else if (structure.status === "nd") {
      const missing = document.createElement("div");
      missing.className = "mol-missing";
      missing.textContent = "Structure not determined";
      figure.append(missing);
    } else {
      const missing = document.createElement("div");
      missing.className = "unparsed";
      const code = document.createElement("code");
      code.textContent = structure.smiles || "Structure could not be drawn";
      missing.append(code);
      figure.append(missing);
    }
    const caption = centerCaption(structure);
    if (caption) {
      const note = document.createElement("figcaption");
      note.textContent = caption;
      figure.append(note);
    }
    box.append(figure);
  });
  cell.append(box);
  return cell;
}

function svgElement(svg) {
  const host = document.createElement("div");
  const cleaned = String(svg).replace(/<\?xml[^>]*>/g, "").trim();
  if (!cleaned.startsWith("<svg")) {
    host.textContent = "Structure could not be drawn";
    return host;
  }
  host.innerHTML = cleaned;
  const node = host.querySelector("svg");
  if (!node) return host;
  node.setAttribute("role", "img");
  node.removeAttribute("width");
  node.removeAttribute("height");
  return node;
}

function centerCaption(structure) {
  if (structure.status === "nd") return "";
  const center = structure.center || "";
  if (center === "NF") return "Ionization center not identified";
  if (center === "ND") return "Ionization center not determined";
  return "";
}

function compoundCell(group, span) {
  const cell = document.createElement("td");
  cell.rowSpan = span;
  cell.className = "compound-cell";
  const name = document.createElement("strong");
  name.textContent = group.compound;
  cell.append(name);
  const details = document.createElement("details");
  const summary = document.createElement("summary");
  summary.textContent = "Identifiers";
  details.append(summary);
  details.append(identifierLine("CAS", group.cas));
  details.append(identifierLine("SMILES", group.smiles));
  details.append(identifierLine("InChI", group.inchi));
  details.append(identifierLine("InChIKey", group.inchikey));
  cell.append(details);
  return cell;
}

function identifierLine(label, value) {
  const line = document.createElement("div");
  line.className = "meta";
  if (!value) {
    line.textContent = label + " —";
    return line;
  }
  line.append(document.createTextNode(label + " "));
  const code = document.createElement("code");
  code.textContent = value;
  line.append(code);
  return line;
}

function pkaCell(measurement) {
  const cell = document.createElement("td");
  const value = document.createElement("div");
  value.className = "pka";
  value.textContent = measurement.pka || "—";
  if (commentCaution(measurement.comments)) {
    const mark = document.createElement("span");
    mark.className = "pka-caution";
    mark.textContent = "!";
    mark.title = "This value may be problematic. Read the remarks in the Comments column.";
    mark.setAttribute("role", "img");
    mark.setAttribute("aria-label", mark.title);
    value.append(mark);
  }
  cell.append(value);
  badges(measurement.comments).forEach((name) => {
    const badge = document.createElement("span");
    badge.className = "badge " + name;
    badge.textContent = name;
    cell.append(badge);
  });
  return cell;
}

const CAUTION_PHRASES = [
  "higher than",
  "lower than",
  "overall dissociation constant",
  "pKa1,2",
  "decomposition",
  "probably another compound",
  "approximate",
  "estimated",
  "extrapolated",
  "equal or higher",
  "equal or lower",
  "interpolated",
  "probably erroneus",
  "probably erroneous",
].map((phrase) => new RegExp("\\b" + phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b", "i"));

const CAUTION_RANGE = /\b\d+(?:[.,]\d+)?\s+to\s+\d+(?:[.,]\d+)?\b/;

function commentCaution(comments) {
  const text = comments || "";
  return CAUTION_RANGE.test(text) || CAUTION_PHRASES.some((pattern) => pattern.test(text));
}

function badges(comments) {
  const text = comments || "";
  const found = [];
  if (/\bunreliable\b/i.test(text)) found.push("unreliable");
  else if (/\bdoubtful\b/i.test(text)) found.push("doubtful");
  if (/\bpreferred\b/i.test(text)) found.push("preferred");
  return found;
}

function referenceCell(ref, references) {
  const cell = document.createElement("td");
  if (!ref) {
    cell.textContent = "—";
    return cell;
  }
  const pattern = /[A-Za-z]+\d+/g;
  let last = 0;
  let match;
  while ((match = pattern.exec(ref))) {
    cell.append(document.createTextNode(ref.slice(last, match.index)));
    const code = match[0];
    const info = references[code];
    if (info && info.doi) {
      const link = document.createElement("a");
      link.href = info.doi;
      link.textContent = code;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      if (info.citation) link.title = info.citation;
      cell.append(link);
    } else {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "ref-copy";
      button.textContent = code;
      const citation = (info && info.citation) || code;
      button.dataset.copy = citation;
      button.title = `Click to copy reference: ${citation}`;
      cell.append(button);
    }
    last = match.index + code.length;
  }
  cell.append(document.createTextNode(ref.slice(last)));
  return cell;
}

function openLegend() {
  const body = document.getElementById("legend-body");
  body.replaceChildren();
  if (!legend.length) {
    body.append(paragraph("The abbreviation list could not be loaded.", "help"));
  } else {
    const techniques = legend.filter((item) => item.section === "technique");
    const techniqueNote = legend.find((item) => item.section === "technique_note");
    const notes = legend.filter((item) => item.section === "note" && !isReliabilityNote(item));
    if (techniques.length) {
      const block = document.createElement("div");
      block.className = "legend-block";
      const heading = document.createElement("h3");
      heading.textContent = "Techniques";
      const list = document.createElement("ul");
      list.className = "legend-list";
      techniques.forEach((item) => {
        const line = document.createElement("li");
        const code = document.createElement("code");
        code.textContent = item.code;
        line.append(code, document.createTextNode(" — " + item.body));
        list.append(line);
      });
      block.append(heading, list);
      if (techniqueNote) block.append(paragraph(techniqueNote.body, "help"));
      body.append(block);
    }
    if (notes.length) {
      const block = document.createElement("div");
      block.className = "legend-block";
      const heading = document.createElement("h3");
      heading.textContent = "Other comments";
      const list = document.createElement("ul");
      list.className = "legend-list";
      notes.forEach((item) => {
        const line = document.createElement("li");
        const title = document.createElement("strong");
        title.textContent = item.code.replace(/\s+$/g, "");
        line.append(title, document.createTextNode(" — " + item.body));
        list.append(line);
      });
      block.append(heading, list);
      body.append(block);
    }
  }
  document.getElementById("legend-dialog").showModal();
}

function isReliabilityNote(item) {
  return item.section === "note" && /\b(preferred|doubtful|unreliable)\b/i.test(item.code || "");
}

function reliabilityTitle(code) {
  const match = String(code || "").match(/preferred|doubtful|unreliable/i);
  if (!match) return code;
  const word = match[0].toLowerCase();
  return word.charAt(0).toUpperCase() + word.slice(1);
}

function withoutSheetPointer(text) {
  return String(text || "").replace(/\s*See details in the sheet [“"]Measurement uncertainty[”"]\.?/i, "").trim();
}

function infoHeading(text) {
  const heading = document.createElement("h3");
  heading.textContent = text;
  return heading;
}

function infoTable(headers, rows) {
  const table = document.createElement("table");
  table.className = "info-table";
  const head = document.createElement("thead");
  const headRow = document.createElement("tr");
  headers.forEach((label) => {
    const cell = document.createElement("th");
    cell.scope = "col";
    cell.textContent = label;
    headRow.append(cell);
  });
  head.append(headRow);
  const body = document.createElement("tbody");
  rows.forEach((row) => {
    const line = document.createElement("tr");
    row.forEach((value) => {
      const cell = document.createElement("td");
      cell.textContent = value || "—";
      line.append(cell);
    });
    body.append(line);
  });
  table.append(head, body);
  return table;
}

function openPkaInfo() {
  const body = document.getElementById("pka-dialog-body");
  body.replaceChildren();
  const notes = legend.filter(isReliabilityNote);
  const order = ["preferred", "doubtful", "unreliable"];
  notes.sort((left, right) => {
    const rank = (item) => order.findIndex((name) => new RegExp("\\b" + name + "\\b", "i").test(item.code || ""));
    return rank(left) - rank(right);
  });
  if (!notes.length) {
    body.append(paragraph("The label descriptions could not be loaded.", "help"));
  } else {
    const list = document.createElement("ul");
    list.className = "legend-list";
    notes.forEach((item) => {
      const line = document.createElement("li");
      const title = document.createElement("strong");
      title.textContent = reliabilityTitle(item.code);
      line.append(title, document.createTextNode(" — " + withoutSheetPointer(item.body)));
      list.append(line);
    });
    body.append(list);
  }
  body.append(paragraph("Unlabeled values are those whose comment does not mark them as preferred, doubtful, or unreliable. The estimates below are averages: an individual published value can be more precise or less precise than the figure given for its solvent and label.", "help"));

  const pooled = document.createElement("div");
  pooled.className = "legend-block";
  pooled.append(infoHeading("Pooled standard deviations of unlabeled values"));
  pooled.append(paragraph("These are the standard deviations pooled from the unlabeled measurements, shown the way the worksheet formats them. Where a solvent, acid center, and compound class are listed, that class-specific figure is the suitable estimate. Acetone has only an overall figure.", "help"));
  pooled.append(infoTable(
    ["Solvent", "Overall", "Acid center", "For that center", "Compound class", "For that class"],
    pooledUnlabeled
  ));
  body.append(pooled);

  const approximate = document.createElement("div");
  approximate.className = "legend-block";
  approximate.append(infoHeading("Approximate uncertainties by label"));
  approximate.append(paragraph("These are the very approximate estimates published with the original table, through version 1.5.0. Use them when the pooled standard deviations above do not cover the case. For Unreliable compounds, the pKa values can be wrong by more than 3 units (in some cases as much as 10 units).", "help"));
  approximate.append(infoTable(
    ["Solvent", "Preferred", "Unlabeled", "Doubtful"],
    labelUncertainty
  ));
  body.append(approximate);
  document.getElementById("pka-dialog").showModal();
}

function openStructure(id) {
  const item = structureStore.get(id);
  if (!item) return;
  openStructureItem = item;
  document.getElementById("structure-dialog-title").textContent = item.name || "Structure";
  const body = document.getElementById("structure-dialog-body");
  body.replaceChildren(svgElement(item.svg));
  document.getElementById("structure-dialog").showModal();
}

function fileStem(name) {
  const stem = String(name || "structure").replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim();
  return (stem || "structure").slice(0, 80);
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function svgForExport(svg) {
  let text = String(svg).replace(/<\?xml[^>]*>/g, "").trim();
  if (!/^<svg/i.test(text)) throw new Error("The drawing is not an SVG image.");
  if (!/\sxmlns=/.test(text)) text = text.replace(/<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  return text;
}

function svgToPng(svg, scale) {
  const text = svgForExport(svg);
  const widthMatch = /width=['"]([\d.]+)/i.exec(text);
  const heightMatch = /height=['"]([\d.]+)/i.exec(text);
  const width = widthMatch ? Number(widthMatch[1]) : 340;
  const height = heightMatch ? Number(heightMatch[1]) : 230;
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([text], { type: "image/svg+xml;charset=utf-8" }));
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement("canvas");
      const sourceWidth = image.naturalWidth || width;
      const sourceHeight = image.naturalHeight || height;
      canvas.width = Math.max(1, Math.round(sourceWidth * scale));
      canvas.height = Math.max(1, Math.round(sourceHeight * scale));
      const context = canvas.getContext("2d");
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      canvas.toBlob((blob) => {
        URL.revokeObjectURL(url);
        if (blob) resolve(blob);
        else reject(new Error("The image could not be encoded."));
      }, "image/png");
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("The image could not be drawn."));
    };
    image.src = url;
  });
}

async function saveStructurePng() {
  if (!openStructureItem) return;
  const stem = fileStem(openStructureItem.name);
  try {
    const png = await svgToPng(openStructureItem.svg, 6);
    downloadBlob(png, stem + ".png");
  } catch (err) {
    showToast("The image could not be saved.");
  }
}

function saveStructureSvg() {
  if (!openStructureItem) return;
  const stem = fileStem(openStructureItem.name);
  try {
    downloadBlob(new Blob([svgForExport(openStructureItem.svg)], { type: "image/svg+xml" }), stem + ".svg");
  } catch (err) {
    showToast("The image could not be saved.");
  }
}

function showToast(message) {
  toast.textContent = message;
  toast.hidden = false;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toast.hidden = true;
  }, 1800);
}

function copyWithCommand(text) {
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.top = "0";
  area.style.left = "0";
  document.body.append(area);
  area.focus();
  area.select();
  area.setSelectionRange(0, area.value.length);
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch (err) {
    ok = false;
  }
  area.remove();
  return ok;
}

async function copyText(text) {
  // Copy before any await so the click still counts as the user gesture.
  if (copyWithCommand(text)) return true;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (err) {
    return false;
  }
}

async function clearEditor() {
  const ketcher = ketcherApi();
  if (!ketcher) return;
  try {
    await ketcher.setMolecule("");
  } catch (err) {
    /* An empty canvas is enough; a failed clear still leaves the text box empty. */
  }
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (searching) return;
  closeDropdowns();
  const payload = await collectPayload(1);
  searchNote = "";
  await runSearch(payload);
});

document.getElementById("clear-button").addEventListener("click", async () => {
  form.reset();
  structureInput.value = "";
  identifierInput.value = "";
  updateSolventButton();
  updateLabelButton();
  refreshClasses();
  await clearEditor();
  lastPayload = null;
  searchNote = "";
  results.replaceChildren(paragraph("Enter a structure identifier and press Search.", "hint"));
});

pageSizeSelect.addEventListener("change", () => {
  if (!lastPayload || searching) return;
  lastPayload = { ...lastPayload, page: 1, page_size: Number(pageSizeSelect.value) };
  runSearch(lastPayload, { fallback: false, note: searchNote });
});

document.querySelectorAll(".dropdown").forEach((root) => {
  const button = root.querySelector(".dropdown-button");
  const panel = root.querySelector(".dropdown-panel");
  button.addEventListener("click", () => {
    const willOpen = panel.hidden;
    closeDropdowns();
    if (willOpen) {
      panel.hidden = false;
      button.setAttribute("aria-expanded", "true");
    }
  });
});

document.querySelector(".filters").addEventListener("change", (event) => {
  const name = event.target.name;
  if (name === "solvent") updateSolventButton();
  else if (name === "label") updateLabelButton();
  else if (name === "main" || name === "l1" || name === "l2" || name === "l3") refreshClasses();
});

document.addEventListener("click", (event) => {
  document.querySelectorAll(".dropdown").forEach((root) => {
    if (root.contains(event.target)) return;
    const panel = root.querySelector(".dropdown-panel");
    const button = root.querySelector(".dropdown-button");
    panel.hidden = true;
    button.setAttribute("aria-expanded", "false");
  });
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeDropdowns();
});

results.addEventListener("click", async (event) => {
  const legendButton = event.target.closest("[data-legend]");
  if (legendButton) {
    if (legendButton.dataset.legend === "pka") openPkaInfo();
    else openLegend();
    return;
  }
  const structureButton = event.target.closest("[data-structure]");
  if (structureButton) {
    openStructure(structureButton.dataset.structure);
    return;
  }
  const copyButton = event.target.closest("[data-copy]");
  if (copyButton) {
    const ok = await copyText(copyButton.dataset.copy || copyButton.textContent);
    showToast(ok ? "Reference copied." : "The reference could not be copied.");
  }
});

structureInput.addEventListener("blur", async () => {
  const text = structureInput.value.trim();
  const ketcher = ketcherApi();
  if (!ketcher || !text) return;
  try {
    await ketcher.setMolecule(text);
  } catch (err) {
    /* The text is still sent to the server if the editor cannot lay it out. */
  }
});

document.getElementById("structure-save-png").addEventListener("click", () => {
  saveStructurePng();
});

document.getElementById("structure-save-svg").addEventListener("click", () => {
  saveStructureSvg();
});

document.getElementById("export-cancel").addEventListener("click", () => {
  document.getElementById("export-dialog").close();
});

document.getElementById("export-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!lastPayload) return;
  const status = document.getElementById("export-status");
  const button = document.getElementById("export-download");
  const file = document.querySelector('input[name="export-file"]:checked').value;
  const images = document.getElementById("export-images").checked;
  button.disabled = true;
  status.textContent = "Preparing the file…";
  try {
    const response = await fetch("api/export", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...lastPayload, file, images }),
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      status.textContent = data.error || "The file could not be prepared.";
      return;
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const disposition = response.headers.get("Content-Disposition") || "";
    const named = /filename=\"?([^\";]+)\"?/.exec(disposition);
    link.href = url;
    link.download = named ? named[1] : file === "csv" ? "pka-results.csv" : "pka-results.xlsx";
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    status.textContent = "";
    document.getElementById("export-dialog").close();
  } catch (err) {
    status.textContent = "The file could not be prepared.";
  } finally {
    button.disabled = false;
  }
});

window.addEventListener("message", (event) => {
  const frame = document.getElementById("ketcher-frame");
  if (!frame || event.source !== frame.contentWindow) return;
  const data = event.data || {};
  if (data.eventType === "init") {
    ketcherReady = true;
    editorStatus.hidden = true;
  }
});

fetch("api/meta")
  .then((response) => response.json())
  .then((meta) => {
    classes = meta.classes || [];
    legend = meta.legend || [];
    refreshClasses();
    const stats = document.getElementById("db-stats");
    stats.textContent = `${meta.rows.toLocaleString("en-GB")} rows | ${meta.compounds.toLocaleString("en-GB")} compounds | ${meta.measurements.toLocaleString("en-GB")} pKa values`;
    if (!meta.ketcher) {
      document.getElementById("ketcher-frame").hidden = true;
      editorStatus.hidden = false;
      editorStatus.textContent = "The Ketcher editor is not installed. Type a SMILES or SMARTS string, or run setup.sh.";
    }
  })
  .catch(() => {
    editorStatus.hidden = false;
    editorStatus.textContent = "The database description could not be loaded.";
  });
