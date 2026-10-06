"""Search interface for the nonaqueous pKa compilation.

Run ./setup.sh once, then ./start.sh. The site listens on port 8000.
"""

from __future__ import annotations

import mimetypes
import os
import re
import sqlite3
import threading
import time
from pathlib import Path

mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("application/wasm", ".wasm")

from flask import Flask, jsonify, request, send_from_directory

from chemistry import (
    SOLVENT_IDS,
    SOLVENT_NAMES,
    SOLVENTS,
    depict,
    mol_for_match,
    pair_structures,
    parse_query,
    structure_matches,
)

ROOT = Path(__file__).resolve().parent
DATABASE = ROOT / "data" / "pka.sqlite"
STATIC = ROOT / "static"
PAGE_SIZE = 20

INCHIKEY_RE = re.compile(r"^[A-Z]{14}-[A-Z]{10}-[A-Z]$", re.IGNORECASE)
CAS_RE = re.compile(r"^\d{2,7}-\d{2}-\d$")
INTERNAL_RE = re.compile(r"^[A-Za-z]+\d+_\d+$")
REF_CODE_RE = re.compile(r"[A-Za-z]+\d+")

app = Flask(__name__, static_folder=str(STATIC), static_url_path="")
app.json.sort_keys = False


def _pieces(value: str) -> list[str]:
    text = (value or "").strip()
    if not text:
        return []
    parts = [part.strip() for part in text.split(" + ")]
    pieces = []
    for part in parts + [text]:
        if part and part.upper() != "ND" and part not in pieces:
            pieces.append(part)
    return pieces


def _inchi_variants(value: str) -> list[str]:
    text = value.strip()
    variants = [text]
    lower = text.lower()
    if lower.startswith("inchi=1s/"):
        variants.append("InChI=1/" + text.split("/", 1)[1])
    elif lower.startswith("inchi=1/"):
        variants.append("InChI=1S/" + text.split("/", 1)[1])
    elif "/" in text and not lower.startswith("inchi="):
        variants.append("InChI=1S/" + text)
        variants.append("InChI=1/" + text)
    return variants


class Catalog:
    def __init__(self, database: Path):
        self.database = database
        self.entries: list[dict] = []
        self.measures: dict[int, list[dict]] = {}
        self.refs: dict[str, dict] = {}
        self.classes: list[dict] = []
        self.n_measurements = 0
        self.lock = threading.Lock()

    def load(self) -> None:
        connection = sqlite3.connect(self.database)
        connection.row_factory = sqlite3.Row
        entries = []
        for row in connection.execute("SELECT * FROM entries ORDER BY entry_id"):
            entry = dict(row)
            entry["name_cf"] = entry["compound"].casefold()
            entry["cas_set"] = {part.casefold() for part in _pieces(entry["cas"])}
            entry["inchi_set"] = {part for part in _pieces(entry["inchi"])}
            entry["inchikey_set"] = {part.upper() for part in _pieces(entry["inchikey"])}
            structures = pair_structures(
                entry["atom_mapped_smiles"],
                entry["canonical_smiles"],
                entry["acid_center"],
            )
            components = []
            for spec in structures:
                components.append(
                    {
                        "smiles": spec["smiles"],
                        "center": spec["center"],
                        "mol": mol_for_match(spec["smiles"]),
                    }
                )
            entry["components"] = components
            entries.append(entry)

        measures: dict[int, list[dict]] = {}
        n_measurements = 0
        for row in connection.execute(
            "SELECT entry_id, solvent, pka, ref, comments FROM measurements ORDER BY entry_id"
        ):
            item = dict(row)
            measures.setdefault(item["entry_id"], []).append(item)
            if item["pka"]:
                n_measurements += 1

        refs = {}
        for row in connection.execute("SELECT code, citation, doi FROM refs"):
            refs[row["code"]] = {"citation": row["citation"], "doi": _doi_url(row["doi"])}
        connection.close()

        classes = []
        seen = set()
        for entry in entries:
            key = (entry["main"], entry["l1"], entry["l2"], entry["l3"])
            if key in seen:
                continue
            seen.add(key)
            classes.append({"main": key[0], "l1": key[1], "l2": key[2], "l3": key[3]})
        classes.sort(key=lambda item: (item["main"], item["l1"], item["l2"], item["l3"]))

        self.entries = entries
        self.measures = measures
        self.refs = refs
        self.classes = classes
        self.n_measurements = n_measurements
        parsed = sum(1 for entry in entries for comp in entry["components"] if comp["mol"] is not None)
        print(
            f"Loaded {len(entries)} rows, {len({e['internal_id'] for e in entries})} compounds, "
            f"{parsed} structures.",
            flush=True,
        )

    def meta(self) -> dict:
        compounds = len({entry["internal_id"] for entry in self.entries})
        return {
            "rows": len(self.entries),
            "compounds": compounds,
            "measurements": self.n_measurements,
            "solvents": list(SOLVENTS),
            "classes": self.classes,
            "ketcher": (STATIC / "ketcher" / "index.html").is_file(),
        }

    def search(self, payload: dict) -> dict:
        started = time.perf_counter()
        page = payload["page"]
        with self.lock:
            matched = [entry for entry in self.entries if self._accepts(entry, payload)]
            groups = _group(matched)
            total = len(groups)
            start = (page - 1) * PAGE_SIZE
            page_groups = groups[start : start + PAGE_SIZE]
            results, references = self._present(page_groups, payload["solvents"])
        elapsed_ms = int((time.perf_counter() - started) * 1000)
        measurements = sum(len(group["measurements"]) for group in results)
        return {
            "total": total,
            "page": page,
            "page_size": PAGE_SIZE,
            "page_measurements": measurements,
            "elapsed_ms": elapsed_ms,
            "results": results,
            "references": references,
        }

    def _accepts(self, entry: dict, payload: dict) -> bool:
        if payload["main"] and entry["main"] != payload["main"]:
            return False
        if payload["l1"] and entry["l1"] != payload["l1"]:
            return False
        if payload["l2"] and entry["l2"] != payload["l2"]:
            return False
        if payload["l3"] and entry["l3"] != payload["l3"]:
            return False
        if payload["solvents"]:
            wanted = payload["solvents"]
            measurements = self.measures.get(entry["entry_id"], [])
            if not any(item["solvent"] in wanted for item in measurements):
                return False
        if payload["identifier"] and not self._identifier_match(entry, payload):
            return False
        if payload["query_mol"] is not None and not self._structure_match(entry, payload):
            return False
        return True

    def _identifier_match(self, entry: dict, payload: dict) -> bool:
        kind = payload["identifier_kind"]
        value = payload["identifier"]
        if kind == "name":
            return value.casefold() in entry["name_cf"]
        if kind == "cas":
            parts = [part.strip() for part in value.split(" + ") if part.strip().upper() != "ND"]
            return bool(parts) and all(part.casefold() in entry["cas_set"] for part in parts)
        if kind == "internal_id":
            return entry["internal_id"].casefold() == value.casefold()
        if kind == "inchikey":
            parts = [part.strip().upper() for part in value.split(" + ") if part.strip()]
            return bool(parts) and all(part in entry["inchikey_set"] for part in parts)
        if kind == "inchi":
            parts = [part.strip() for part in value.split(" + ") if part.strip()]
            return bool(parts) and all(
                any(variant in entry["inchi_set"] for variant in _inchi_variants(part))
                for part in parts
            )
        if kind == "smiles":
            return self._structure_match(entry, payload, mol_key="identifier_mol", mode="exact")
        return False

    def _structure_match(self, entry: dict, payload: dict, mol_key="query_mol", mode=None) -> bool:
        query = payload[mol_key]
        if query is None:
            return False
        mode = payload["match"] if mode is None else mode
        kind = payload["query_kind"] if mol_key == "query_mol" else "mol"
        cache = payload.setdefault("_match_cache", {})
        for component in entry["components"]:
            key = (component["smiles"], mode, kind, id(query))
            hit = cache.get(key)
            if hit is None:
                target = component["mol"]
                hit = target is not None and structure_matches(target, query, mode, kind)
                cache[key] = hit
            if hit:
                return True
        return False

    def _present(self, groups: list[list[dict]], solvents: set[str]) -> tuple[list[dict], dict]:
        results = []
        used_refs: dict[str, dict] = {}
        solvent_order = {solvent: index for index, solvent in enumerate(SOLVENT_IDS)}
        for group in groups:
            head = group[0]
            structures = []
            for component in head["components"]:
                smiles = component["smiles"]
                center = component["center"]
                if not smiles or smiles.upper() == "ND":
                    structures.append({"status": "nd", "center": center, "svg": "", "smiles": ""})
                    continue
                svg = depict(smiles, center)
                if svg:
                    structures.append(
                        {"status": "ok", "center": center, "svg": svg, "smiles": smiles}
                    )
                else:
                    structures.append(
                        {"status": "unparsed", "center": center, "svg": "", "smiles": smiles}
                    )
            measurements = []
            for entry in group:
                for item in self.measures.get(entry["entry_id"], []):
                    if solvents and item["solvent"] not in solvents:
                        continue
                    measurements.append(
                        {
                            "row": entry["entry_id"],
                            "solvent": item["solvent"],
                            "solvent_name": SOLVENT_NAMES.get(item["solvent"], item["solvent"]),
                            "pka": item["pka"],
                            "ref": item["ref"],
                            "comments": item["comments"],
                        }
                    )
                    for code in REF_CODE_RE.findall(item["ref"] or ""):
                        if code in self.refs and code not in used_refs:
                            used_refs[code] = self.refs[code]
            measurements.sort(key=lambda item: (solvent_order.get(item["solvent"], 99), item["row"], item["pka"]))
            results.append(
                {
                    "compound": head["compound"],
                    "cas": head["cas"],
                    "internal_id": head["internal_id"],
                    "inchi": head["inchi"],
                    "inchikey": head["inchikey"],
                    "smiles": head["canonical_smiles"] or head["isomeric_smiles"],
                    "main": head["main"],
                    "l1": head["l1"],
                    "l2": head["l2"],
                    "l3": head["l3"],
                    "acid_center": head["acid_center"],
                    "structures": structures,
                    "measurements": measurements,
                }
            )
        return results, used_refs


def _group(entries: list[dict]) -> list[list[dict]]:
    groups: list[list[dict]] = []
    index: dict[tuple, int] = {}
    for entry in entries:
        key = (
            entry["internal_id"],
            entry["acid_center"],
            entry["main"],
            entry["l1"],
            entry["l2"],
            entry["l3"],
            entry["atom_mapped_smiles"] or entry["canonical_smiles"],
        )
        slot = index.get(key)
        if slot is None:
            index[key] = len(groups)
            groups.append([entry])
        else:
            groups[slot].append(entry)
    return groups


def _doi_url(doi: str) -> str:
    text = (doi or "").strip()
    if not text:
        return ""
    text = re.sub(r"^https?://(dx\.)?doi\.org/", "", text, flags=re.IGNORECASE)
    return "https://doi.org/" + text


def _classify_identifier(text: str) -> tuple[str, object]:
    query = text.strip()
    if not query:
        return "", None
    parts = [part.strip() for part in query.split(" + ") if part.strip()]
    if parts and all(part.lower().startswith("inchi=") for part in parts):
        return "inchi", None
    if parts and all(INCHIKEY_RE.match(part) for part in parts):
        return "inchikey", None
    if parts and any(CAS_RE.match(part) for part in parts) and all(
        CAS_RE.match(part) or part.upper() == "ND" for part in parts
    ):
        return "cas", None
    if INTERNAL_RE.match(query):
        return "internal_id", None
    if not any(character.isspace() for character in query):
        mol, _kind, _error = parse_query(query, "smiles", "exact")
        if mol is not None:
            return "smiles", mol
    return "name", None


def _parse_request(payload: dict) -> tuple[dict | None, str | None]:
    if not isinstance(payload, dict):
        return None, "Expected a JSON request."

    identifier = str(payload.get("identifier") or "").strip()
    if len(identifier) > 8000:
        return None, "That identifier is too long."
    structure = str(payload.get("structure") or "").strip()
    if len(structure) > 200000:
        return None, "That structure is too large."
    fmt = payload.get("format") if payload.get("format") in ("mol", "smiles") else "smiles"
    match = payload.get("match") if payload.get("match") in ("contains", "exact") else "exact"

    solvents = payload.get("solvents") or []
    if not isinstance(solvents, list) or any(item not in SOLVENT_IDS for item in solvents):
        return None, "Unknown solvent."

    def clean_class(name: str) -> str:
        value = payload.get(name) or ""
        if not isinstance(value, str):
            return ""
        return value.strip()

    try:
        page = int(payload.get("page") or 1)
    except (TypeError, ValueError):
        page = 1
    page = max(1, page)

    identifier_kind, identifier_mol = _classify_identifier(identifier)
    if identifier_kind == "name" and identifier and len(identifier) < 2:
        return None, "Type at least two characters of the name."

    query_mol = None
    query_kind = "mol"
    if structure:
        query_mol, query_kind, error = parse_query(structure, fmt, match)
        if error:
            return None, error
        if query_mol is None:
            structure = ""

    if not any((identifier, structure, solvents, clean_class("main"), clean_class("l1"), clean_class("l2"), clean_class("l3"))):
        return None, "Enter a name or identifier, a structure, a solvent, or a compound class."

    return {
        "identifier": identifier,
        "identifier_kind": identifier_kind,
        "identifier_mol": identifier_mol,
        "structure": structure,
        "query_mol": query_mol,
        "query_kind": query_kind,
        "match": match,
        "solvents": set(solvents),
        "main": clean_class("main"),
        "l1": clean_class("l1"),
        "l2": clean_class("l2"),
        "l3": clean_class("l3"),
        "page": page,
    }, None


def create_catalog() -> Catalog:
    if not DATABASE.is_file():
        from build_db import build

        print("Building the search database from data/pKa_Data_Table.xlsx …", flush=True)
        build()
    catalog = Catalog(DATABASE)
    catalog.load()
    return catalog


CATALOG = None


def get_catalog() -> Catalog:
    global CATALOG
    if CATALOG is None:
        CATALOG = create_catalog()
    return CATALOG


@app.route("/")
def home():
    return send_from_directory(STATIC, "index.html")


@app.get("/api/meta")
def meta():
    return jsonify(get_catalog().meta())


@app.post("/api/search")
def search():
    payload = request.get_json(silent=True)
    parsed, error = _parse_request(payload if payload is not None else {})
    if error:
        return jsonify(error=error), 400
    return jsonify(get_catalog().search(parsed))


@app.errorhandler(404)
def missing(err):
    if request.path.startswith("/api/"):
        return jsonify(error="Not found"), 404
    return err


def main() -> None:
    get_catalog()
    host = os.environ.get("HOST", "0.0.0.0")
    port = int(os.environ.get("PORT", "8000"))
    print(f"pKa search at http://127.0.0.1:{port}/", flush=True)
    from waitress import serve

    serve(app, host=host, port=port, threads=8)


if __name__ == "__main__":
    main()
