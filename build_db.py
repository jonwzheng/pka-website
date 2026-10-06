"""Build data/pka.sqlite from data/pKa_Data_Table.xlsx."""

from __future__ import annotations

import sqlite3
from pathlib import Path

import openpyxl

from chemistry import SOLVENT_IDS, normalize_acid, pair_structures

ROOT = Path(__file__).resolve().parent
WORKBOOK = ROOT / "data" / "pKa_Data_Table.xlsx"
DATABASE = ROOT / "data" / "pka.sqlite"

_SCHEMA = """
CREATE TABLE entries (
    entry_id INTEGER PRIMARY KEY,
    compound TEXT NOT NULL,
    cas TEXT NOT NULL DEFAULT '',
    canonical_smiles TEXT NOT NULL DEFAULT '',
    isomeric_smiles TEXT NOT NULL DEFAULT '',
    atom_mapped_smiles TEXT NOT NULL DEFAULT '',
    acid_center TEXT NOT NULL DEFAULT '',
    inchi TEXT NOT NULL DEFAULT '',
    inchikey TEXT NOT NULL DEFAULT '',
    internal_id TEXT NOT NULL DEFAULT '',
    main TEXT NOT NULL DEFAULT '',
    l1 TEXT NOT NULL DEFAULT '',
    l2 TEXT NOT NULL DEFAULT '',
    l3 TEXT NOT NULL DEFAULT ''
);

CREATE TABLE measurements (
    entry_id INTEGER NOT NULL,
    solvent TEXT NOT NULL,
    pka TEXT NOT NULL DEFAULT '',
    ref TEXT NOT NULL DEFAULT '',
    comments TEXT NOT NULL DEFAULT ''
);

CREATE TABLE refs (
    code TEXT PRIMARY KEY,
    citation TEXT NOT NULL DEFAULT '',
    doi TEXT NOT NULL DEFAULT ''
);

CREATE INDEX idx_measurements_entry ON measurements(entry_id);
CREATE INDEX idx_entries_internal ON entries(internal_id);
"""


def _text(value) -> str:
    if value is None:
        return ""
    return str(value).strip()


def _pka(value) -> str:
    if value is None:
        return ""
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    if isinstance(value, float):
        return f"{value:.10f}".rstrip("0").rstrip(".")
    if isinstance(value, int):
        return str(value)
    return str(value).strip()


def _header_map(header) -> dict[str, int]:
    return {name: index for index, name in enumerate(header) if name}


def _cell(row, index: dict[str, int], name: str):
    position = index.get(name)
    if position is None or position >= len(row):
        return None
    return row[position]


def build(workbook: Path = WORKBOOK, database: Path = DATABASE) -> None:
    if not workbook.is_file():
        raise SystemExit(f"Workbook not found: {workbook}")

    database.parent.mkdir(parents=True, exist_ok=True)
    if database.exists():
        database.unlink()

    connection = sqlite3.connect(database)
    connection.executescript(_SCHEMA)

    book = openpyxl.load_workbook(workbook, read_only=True, data_only=True)
    _load_entries(connection, book["pKa Data"])
    _load_refs(connection, book["References"])
    book.close()
    connection.commit()

    entries, measurements, refs = connection.execute(
        "SELECT COUNT(*), (SELECT COUNT(*) FROM measurements), (SELECT COUNT(*) FROM refs) FROM entries"
    ).fetchone()
    connection.close()
    print(f"Wrote {database}")
    print(f"{entries} rows, {measurements} pKa values, {refs} references")


def _load_entries(connection: sqlite3.Connection, sheet) -> None:
    rows = sheet.iter_rows(values_only=True)
    header = _header_map(next(rows))
    entry_rows = []
    measurement_rows = []
    for row in rows:
        number = _cell(row, header, "Number")
        compound = _text(_cell(row, header, "Compound"))
        if number is None or not compound:
            continue
        entry_id = int(number)
        entry_rows.append(
            (
                entry_id,
                compound,
                _text(_cell(row, header, "CAS")),
                _text(_cell(row, header, "Canonical_SMILES")),
                _text(_cell(row, header, "Isomeric_SMILES")),
                _text(_cell(row, header, "Atom-mapped_SMILES")),
                normalize_acid(_cell(row, header, "Acid_center_index")),
                _text(_cell(row, header, "InChI")),
                _text(_cell(row, header, "InChIKey")),
                _text(_cell(row, header, "Internal_ID")),
                _text(_cell(row, header, "Main")),
                _text(_cell(row, header, "L1")),
                _text(_cell(row, header, "L2")),
                _text(_cell(row, header, "L3")),
            )
        )
        for solvent in SOLVENT_IDS:
            pka = _pka(_cell(row, header, f"{solvent}_pKa"))
            ref = _text(_cell(row, header, f"{solvent}_Ref"))
            comments = _text(_cell(row, header, f"{solvent}_Comments"))
            if pka or ref or comments:
                measurement_rows.append((entry_id, solvent, pka, ref, comments))

    connection.executemany(
        """
        INSERT INTO entries (
            entry_id, compound, cas, canonical_smiles, isomeric_smiles,
            atom_mapped_smiles, acid_center, inchi, inchikey, internal_id,
            main, l1, l2, l3
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        entry_rows,
    )
    connection.executemany(
        "INSERT INTO measurements (entry_id, solvent, pka, ref, comments) VALUES (?, ?, ?, ?, ?)",
        measurement_rows,
    )


def _load_refs(connection: sqlite3.Connection, sheet) -> None:
    rows = sheet.iter_rows(min_row=2, max_col=3, values_only=True)
    records = {}
    for code, citation, doi in rows:
        key = _text(code)
        if not key:
            continue
        records[key] = (_text(citation), _text(doi))
    connection.executemany(
        "INSERT INTO refs (code, citation, doi) VALUES (?, ?, ?)",
        ((code, citation, doi) for code, (citation, doi) in records.items()),
    )


if __name__ == "__main__":
    build()
