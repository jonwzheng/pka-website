const form = document.getElementById("search-form");
const results = document.getElementById("results");
const searchButton = document.getElementById("search-button");
const identifierInput = document.getElementById("identifier");
const structureInput = document.getElementById("structure-text");
const editorStatus = document.getElementById("editor-status");
const solventButton = document.getElementById("solvent-button");
const solventPanel = document.getElementById("solvent-panel");
const classSelects = {
  main: document.getElementById("class-main"),
  l1: document.getElementById("class-l1"),
  l2: document.getElementById("class-l2"),
  l3: document.getElementById("class-l3"),
};

let classes = [];
let ketcherReady = false;
let lastPayload = null;
let searching = false;

function prettyClass(value, level) {
  if (!value) return "";
  const stripped = level === "main" ? value.replace(/\d+_/g, "") : value.replace(/^[A-Z]_/, "");
  return stripped.replace(/_/g, " ");
}

function fillSelect(select, level, values, previous) {
  const current = previous == null ? select.value : previous;
  select.replaceChildren();
  const all = document.createElement("option");
  all.value = "";
  all.textContent = "All";
  select.append(all);
  values.forEach((value) => {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = prettyClass(value, level);
    option.title = value;
    select.append(option);
  });
  select.value = values.includes(current) ? current : "";
}

function refreshClasses() {
  const main = classSelects.main.value;
  const l1 = classSelects.l1.value;
  const l2 = classSelects.l2.value;
  const mains = unique(classes.map((row) => row.main));
  const l1rows = classes.filter((row) => !main || row.main === main);
  const l2rows = l1rows.filter((row) => !l1 || row.l1 === l1);
  const l3rows = l2rows.filter((row) => !l2 || row.l2 === l2);
  fillSelect(classSelects.main, "main", mains);
  fillSelect(classSelects.l1, "l1", unique(l1rows.map((row) => row.l1).filter(Boolean)));
  fillSelect(classSelects.l2, "l2", unique(l2rows.map((row) => row.l2).filter(Boolean)));
  fillSelect(classSelects.l3, "l3", unique(l3rows.map((row) => row.l3).filter(Boolean)));
}

function unique(values) {
  const seen = new Set();
  const out = [];
  values.forEach((value) => {
    if (!seen.has(value)) {
      seen.add(value);
      out.push(value);
    }
  });
  return out;
}

function selectedSolvents() {
  return Array.from(document.querySelectorAll('input[name="solvent"]:checked')).map((box) => box.value);
}

function updateSolventButton() {
  const selected = selectedSolvents();
  solventButton.textContent = selected.length ? selected.join(", ") : "All solvents";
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
    solvents: selectedSolvents(),
    main: classSelects.main.value,
    l1: classSelects.l1.value,
    l2: classSelects.l2.value,
    l3: classSelects.l3.value,
    page,
  };
}

function setBusy(busy) {
  searching = busy;
  searchButton.disabled = busy;
  searchButton.textContent = busy ? "Searching…" : "Search";
}

async function runSearch(payload) {
  setBusy(true);
  results.replaceChildren(paragraph("Searching…", "hint"));
  try {
    const response = await fetch("api/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await response.json();
    if (!response.ok) {
      showError(data.error || "The search could not be completed.");
      return;
    }
    renderResults(data);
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
  const node = paragraph(message, "error");
  results.append(node);
}

function renderResults(data) {
  results.replaceChildren();
  const summary = document.createElement("div");
  summary.className = "summary";
  const count = document.createElement("p");
  const matchLabel = data.total === 1 ? "match" : "matches";
  const seconds = (data.elapsed_ms / 1000).toFixed(data.elapsed_ms < 1000 ? 2 : 1);
  count.textContent = data.total
    ? `${data.total} ${matchLabel} · page ${data.page} · ${seconds} s`
    : "No matches.";
  summary.append(count);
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

function pager(data) {
  const pages = Math.ceil(data.total / data.page_size);
  const bar = document.createElement("div");
  bar.className = "pager";
  const previous = document.createElement("button");
  previous.type = "button";
  previous.textContent = "Previous";
  previous.disabled = data.page <= 1;
  previous.addEventListener("click", () => changePage(data.page - 1));
  const next = document.createElement("button");
  next.type = "button";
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
  lastPayload = { ...lastPayload, page };
  runSearch(lastPayload);
  results.scrollIntoView({ behavior: "smooth", block: "start" });
}

function resultsTable(data) {
  const scroll = document.createElement("div");
  scroll.className = "table-scroll";
  const table = document.createElement("table");
  const head = document.createElement("thead");
  const headRow = document.createElement("tr");
  ["Structure", "Compound", "Class", "Solvent", "pKa", "Reference", "Comments", "Row"].forEach((label) => {
    const cell = document.createElement("th");
    cell.scope = "col";
    if (label === "pKa") {
      cell.append("p", italic("K"), subscript("a"));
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
        row.append(classCell(group, measurements.length));
      }
      if (!measurement) {
        row.append(plainCell("—", 5));
      } else {
        row.append(plainCell(measurement.solvent, 1, measurement.solvent_name));
        row.append(pkaCell(measurement));
        row.append(referenceCell(measurement.ref, data.references || {}));
        row.append(plainCell(measurement.comments || "—", 1, "", "comments"));
        row.append(plainCell(String(measurement.row)));
      }
      body.append(row);
    });
  });
  table.append(head, body);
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
    figure.setAttribute("aria-label", "Structure of " + group.compound);
    if (structure.status === "ok") {
      figure.append(svgNode(structure.svg));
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

function svgNode(svg) {
  const host = document.createElement("div");
  const cleaned = String(svg).replace(/<\?xml[^>]*>/g, "").trim();
  if (!cleaned.startsWith("<svg")) {
    host.textContent = "Structure could not be drawn";
    return host;
  }
  host.innerHTML = cleaned;
  const node = host.querySelector("svg");
  if (node) {
    node.setAttribute("role", "img");
    node.removeAttribute("width");
    node.removeAttribute("height");
  }
  return host;
}

function centerCaption(structure) {
  if (structure.status === "nd") return "";
  const center = structure.center || "";
  if (center === "NF") return "Ionization center not identified";
  if (center === "ND") return "Ionization center not determined";
  if (/^\d+(,\d+)*$/.test(center)) {
    const label = center.includes(",") ? "Ionization centers " : "Ionization center ";
    return label + center.replace(/,/g, ", ");
  }
  return "";
}

function compoundCell(group, span) {
  const cell = document.createElement("td");
  cell.rowSpan = span;
  cell.className = "compound-cell";
  const name = document.createElement("strong");
  name.textContent = group.compound;
  cell.append(name);
  const cas = document.createElement("div");
  cas.className = "meta";
  cas.textContent = group.cas ? "CAS " + group.cas : "CAS not recorded";
  const ident = document.createElement("div");
  ident.className = "meta";
  ident.textContent = group.internal_id || "";
  cell.append(cas, ident);
  const details = document.createElement("details");
  const summary = document.createElement("summary");
  summary.textContent = "Identifiers";
  details.append(summary);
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

function classCell(group, span) {
  const cell = document.createElement("td");
  cell.rowSpan = span;
  cell.className = "class-cell";
  [["main", "Main"], ["l1", "L1"], ["l2", "L2"], ["l3", "L3"]].forEach(([key, label]) => {
    if (!group[key]) return;
    const line = document.createElement("div");
    line.textContent = label + " " + prettyClass(group[key], key);
    line.title = group[key];
    cell.append(line);
  });
  if (!cell.childNodes.length) cell.textContent = "—";
  return cell;
}

function pkaCell(measurement) {
  const cell = document.createElement("td");
  const value = document.createElement("div");
  value.className = "pka";
  value.textContent = measurement.pka || "—";
  cell.append(value);
  badges(measurement.comments).forEach((name) => {
    const badge = document.createElement("span");
    badge.className = "badge " + name;
    badge.textContent = name;
    cell.append(badge);
  });
  return cell;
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
      const text = document.createElement("span");
      text.textContent = code;
      if (info && info.citation) text.title = info.citation;
      cell.append(text);
    }
    last = match.index + code.length;
  }
  cell.append(document.createTextNode(ref.slice(last)));
  return cell;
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
  solventPanel.hidden = true;
  solventButton.setAttribute("aria-expanded", "false");
  const payload = await collectPayload(1);
  lastPayload = payload;
  await runSearch(payload);
});

document.getElementById("clear-button").addEventListener("click", async () => {
  form.reset();
  structureInput.value = "";
  identifierInput.value = "";
  updateSolventButton();
  refreshClasses();
  await clearEditor();
  lastPayload = null;
  results.replaceChildren(paragraph("Enter a search and press Search. The query is sent only then.", "hint"));
});

solventButton.addEventListener("click", () => {
  const open = solventPanel.hidden;
  solventPanel.hidden = !open;
  solventButton.setAttribute("aria-expanded", open ? "true" : "false");
});

solventPanel.addEventListener("change", updateSolventButton);

document.addEventListener("click", (event) => {
  if (!document.getElementById("solvent-dropdown").contains(event.target)) {
    solventPanel.hidden = true;
    solventButton.setAttribute("aria-expanded", "false");
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    solventPanel.hidden = true;
    solventButton.setAttribute("aria-expanded", "false");
  }
});

Object.values(classSelects).forEach((select) => {
  select.addEventListener("change", refreshClasses);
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

window.addEventListener("message", (event) => {
  const frame = document.getElementById("ketcher-frame");
  if (!frame || event.source !== frame.contentWindow) return;
  const data = event.data || {};
  if (data.eventType === "init") {
    ketcherReady = true;
    editorStatus.textContent = "Draw a structure, or type one above. The drawing is included when you press Search.";
  }
});

fetch("api/meta")
  .then((response) => response.json())
  .then((meta) => {
    classes = meta.classes || [];
    refreshClasses();
    const stats = document.getElementById("db-stats");
    stats.textContent = `${meta.rows.toLocaleString("en-GB")} rows · ${meta.compounds.toLocaleString("en-GB")} compounds · ${meta.measurements.toLocaleString("en-GB")} pKa values`;
    if (!meta.ketcher) {
      document.getElementById("ketcher-frame").hidden = true;
      editorStatus.textContent = "The Ketcher editor is not installed. Type a SMILES or SMARTS string, or run setup.sh.";
    }
  })
  .catch(() => {
    editorStatus.textContent = "The database description could not be loaded.";
  });
