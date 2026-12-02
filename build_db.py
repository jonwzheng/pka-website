"""Build data/pka.sqlite from data/pKa_Data_Table.xlsx."""

from __future__ import annotations

import sqlite3
from decimal import Decimal, ROUND_HALF_UP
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

CREATE TABLE legend (
    position INTEGER PRIMARY KEY,
    section TEXT NOT NULL,
    code TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL DEFAULT ''
);

CREATE INDEX idx_measurements_entry ON measurements(entry_id);
CREATE INDEX idx_entries_internal ON entries(internal_id);
"""


def _text(value) -> str:
    if value is None:
        return ""
    return str(value).strip()


def _general_number(value) -> str:
    if isinstance(value, bool):
        return str(value)
    if isinstance(value, int):
        return str(value)
    if isinstance(value, float):
        if value.is_integer():
            return str(int(value))
        return f"{value:.12f}".rstrip("0").rstrip(".")
    return str(value).strip()


def _fixed_number(value, decimals: int) -> str:
    """Match Excel's fixed decimal formats, including 11 shown as 11.0."""
    quant = Decimal("1").scaleb(-decimals)
    number = Decimal(str(value if not isinstance(value, float) else _general_number(value)))
    rounded = number.quantize(quant, rounding=ROUND_HALF_UP)
    return f"{rounded:.{decimals}f}"


def _format_pka(value, number_format: str) -> str:
    """Render a pKa the way Excel shows it, not as the raw stored number."""
    if value is None:
        return ""
    if isinstance(value, str):
        return value.strip()
    fmt = (number_format or "General").split(";")[0].strip()
    if fmt in ("0.0", "0.00", "0.000", "0.0000"):
        return _fixed_number(value, len(fmt.split(".", 1)[1]))
    if fmt == "0":
        return _fixed_number(value, 0)
    return _general_number(value)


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

    # data_only reads Excel's cached cell values, so a pKa formula is stored
    # as the number Excel displays. Number formats still come from the cells.
    book = openpyxl.load_workbook(workbook, read_only=False, data_only=True)
    _load_entries(connection, book["pKa Data"])
    _load_refs(connection, book["References"])
    _load_legend(connection, book["Comments"])
    book.close()
    connection.commit()

    entries, measurements, refs = connection.execute(
        "SELECT COUNT(*), (SELECT COUNT(*) FROM measurements), (SELECT COUNT(*) FROM refs) FROM entries"
    ).fetchone()
    connection.close()
    print(f"Wrote {database}")
    print(f"{entries} rows, {measurements} pKa values, {refs} references")


def _load_entries(connection: sqlite3.Connection, sheet) -> None:
    rows = sheet.iter_rows()
    header = _header_map(cell.value for cell in next(rows))
    entry_rows = []
    measurement_rows = []
    for row in rows:
        number = _cell(row, header, "Number")
        number = number.value if number is not None else None
        compound_cell = _cell(row, header, "Compound")
        compound = _text(compound_cell.value if compound_cell is not None else None)
        if number is None or not compound:
            continue
        entry_id = int(number)

        def value(name: str):
            cell = _cell(row, header, name)
            return None if cell is None else cell.value

        entry_rows.append(
            (
                entry_id,
                compound,
                _text(value("CAS")),
                _text(value("Canonical_SMILES")),
                _text(value("Isomeric_SMILES")),
                _text(value("Atom-mapped_SMILES")),
                normalize_acid(value("Acid_center_index")),
                _text(value("InChI")),
                _text(value("InChIKey")),
                _text(value("Internal_ID")),
                _text(value("Main")),
                _text(value("L1")),
                _text(value("L2")),
                _text(value("L3")),
            )
        )
        for solvent in SOLVENT_IDS:
            pka_cell = _cell(row, header, f"{solvent}_pKa")
            ref_cell = _cell(row, header, f"{solvent}_Ref")
            comment_cell = _cell(row, header, f"{solvent}_Comments")
            if pka_cell is None:
                pka = ""
            else:
                pka = _format_pka(pka_cell.value, pka_cell.number_format)
            ref = _text(None if ref_cell is None else ref_cell.value)
            comments = _text(None if comment_cell is None else comment_cell.value)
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


def _load_legend(connection: sqlite3.Connection, sheet) -> None:
    """Abbreviations and comment labels from the Comments worksheet."""
    records = []
    reading = False
    for row in sheet.iter_rows(max_col=3, values_only=True):
        cells = list(row) + [None, None, None]
        label = _text(cells[0])
        code = _text(cells[1])
        meaning = _text(cells[2])
        if label == "Conditions and comments:":
            reading = True
            continue
        if label.startswith("Classification of compounds"):
            break
        if not reading:
            continue
        if label == "Techniques" and code and meaning:
            records.append(("technique", code, meaning))
            continue
        if not label and code and meaning:
            records.append(("technique", code, meaning))
            continue
        if not label and code and not meaning:
            records.append(("technique_note", "", code))
            continue
        if label and not code and not meaning:
            records.append(("technique_note", "", label))
            continue
        if label and code:
            records.append(("note", label, code))
    connection.executemany(
        "INSERT INTO legend (position, section, code, body) VALUES (?, ?, ?, ?)",
        ((index, section, code, body) for index, (section, code, body) in enumerate(records)),
    )


if __name__ == "__main__":
    build()
