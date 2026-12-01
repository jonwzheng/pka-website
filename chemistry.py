"""RDKit helpers for structure search and ionization-center drawings."""

from __future__ import annotations

import re
from functools import lru_cache
from io import BytesIO

from PIL import Image
from rdkit import Chem
from rdkit import RDLogger
from rdkit.Chem.Draw import rdMolDraw2D

RDLogger.DisableLog("rdApp.*")

SOLVENTS = (
    {"id": "DMSO", "label": "DMSO", "name": "dimethyl sulfoxide"},
    {"id": "MeCN", "label": "MeCN", "name": "acetonitrile"},
    {"id": "DMF", "label": "DMF", "name": "N,N-dimethylformamide"},
    {"id": "Pyridine", "label": "pyridine", "name": "pyridine"},
    {"id": "Acetone", "label": "acetone", "name": "acetone"},
    {"id": "PC", "label": "PC", "name": "propylene carbonate"},
    {"id": "THF", "label": "THF", "name": "tetrahydrofuran"},
)
SOLVENT_IDS = tuple(item["id"] for item in SOLVENTS)
SOLVENT_NAMES = {item["id"]: item["name"] for item in SOLVENTS}

_PLUS = " + "
_MAP_NUMBER = re.compile(r":(\d+)(?!\d)")
_HIGHLIGHT = (0.86, 0.36, 0.09)


def split_plus(value) -> list[str]:
    if value is None:
        return []
    text = str(value).strip()
    if not text:
        return []
    return [part.strip() for part in text.split(_PLUS) if part.strip()]


def normalize_acid(value) -> str:
    if value is None:
        return ""
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    if isinstance(value, int):
        return str(value)
    text = str(value).strip()
    text = re.sub(r"\s*\+\s*", " + ", text)
    return text


def _centers(acid: str) -> list[str]:
    if not acid:
        return []
    if " + " in acid:
        return [part.strip() for part in acid.split(" + ")]
    return [acid.strip()]


def _contains_map(smiles: str, token: str) -> bool:
    if not token.isdigit():
        return False
    return re.search(rf":{token}(?!\d)", smiles) is not None


def pair_structures(mapped, canonical, acid) -> list[dict]:
    """Pair each structure with the ionization-center label that belongs to it.

    Several acids are stored as two (or more) structures joined by " + ",
    with a matching list of center indices. A single center is attached to
    the structure that actually carries that atom-map number.
    """
    acid_text = normalize_acid(acid)
    structures = split_plus(mapped) or split_plus(canonical)
    centers = _centers(acid_text)
    if not structures:
        return []

    def pack(smiles: str, center: str) -> dict:
        return {"smiles": smiles, "center": center}

    if len(centers) == len(structures):
        return [pack(smiles, center) for smiles, center in zip(structures, centers)]

    if len(structures) == 1:
        numeric = [center for center in centers if center.isdigit()]
        if numeric:
            return [pack(structures[0], ",".join(numeric))]
        token = centers[0] if centers else ""
        return [pack(structures[0], token)]

    if len(centers) == 1:
        token = centers[0]
        paired = []
        used = False
        for smiles in structures:
            if not used and _contains_map(smiles, token):
                paired.append(pack(smiles, token))
                used = True
            else:
                paired.append(pack(smiles, "ND" if smiles.upper() == "ND" else ""))
        if not used and token not in ("", "ND", "NF"):
            for item in paired:
                if item["smiles"].upper() != "ND":
                    item["center"] = token
                    break
        return paired

    paired = []
    for index, smiles in enumerate(structures):
        center = centers[index] if index < len(centers) else ""
        paired.append(pack(smiles, center))
    return paired


def _strip_maps(mol: Chem.Mol) -> Chem.Mol:
    for atom in mol.GetAtoms():
        if atom.GetAtomMapNum():
            atom.SetAtomMapNum(0)
    return mol


def mol_for_match(smiles: str):
    if not smiles or smiles.strip().upper() == "ND":
        return None
    mol = Chem.MolFromSmiles(smiles)
    if mol is None:
        return None
    return _strip_maps(mol)


def has_stereo(mol: Chem.Mol) -> bool:
    for atom in mol.GetAtoms():
        if atom.GetChiralTag() != Chem.ChiralType.CHI_UNSPECIFIED:
            return True
    for bond in mol.GetBonds():
        if bond.GetStereo() not in (
            Chem.BondStereo.STEREONONE,
            Chem.BondStereo.STEREOANY,
        ):
            return True
    return False


def _radical(mol: Chem.Mol) -> bool:
    return any(atom.GetNumRadicalElectrons() for atom in mol.GetAtoms())


def _mol_from_block(text: str):
    """Read a Ketcher/Indigo molfile. Those files need a blank title line."""
    block = text.replace("\r\n", "\n").replace("\r", "\n").strip("\n")
    candidates = [block + "\n", "\n" + block + "\n"]
    for candidate in candidates:
        mol = Chem.MolFromMolBlock(candidate, sanitize=True, removeHs=True)
        if mol is not None and mol.GetNumAtoms() > 0:
            return mol
        mol = Chem.MolFromMolBlock(candidate, sanitize=False, removeHs=True)
        if mol is not None and mol.GetNumAtoms() > 0:
            try:
                Chem.SanitizeMol(mol)
            except Exception:
                continue
            return mol
    return None


def parse_query(text: str, fmt: str, mode: str):
    """Return (mol, kind, error). kind is 'mol' or 'smarts'."""
    raw = (text or "").strip()
    if not raw:
        return None, None, None

    looks_like_molfile = fmt == "mol" or "V2000" in raw or "V3000" in raw
    mol = _mol_from_block(text or "") if looks_like_molfile else None
    if mol is None and not looks_like_molfile:
        mol = Chem.MolFromSmiles(raw)
    # Bracket fragments such as [OH] or [CH3] are radicals as SMILES, but in a
    # "contains" query they are meant as SMARTS atom expressions.
    if (
        mol is not None
        and mode == "contains"
        and not looks_like_molfile
        and _radical(mol)
    ):
        smarts = Chem.MolFromSmarts(raw)
        if smarts is not None and smarts.GetNumAtoms() > 0:
            return smarts, "smarts", None
    if mol is not None:
        if mol.GetNumAtoms() == 0:
            return None, None, None
        _strip_maps(mol)
        try:
            mol = Chem.RemoveHs(mol)
        except Exception:
            pass
        if mol.GetNumHeavyAtoms() == 0:
            return None, None, "The structure has no atoms to search with."
        return mol, "mol", None

    if mode == "contains":
        smarts = Chem.MolFromSmarts(raw)
        if smarts is not None and smarts.GetNumAtoms() > 0:
            return smarts, "smarts", None

    if mode == "exact":
        return None, None, (
            "That input is not a complete structure. "
            "Choose “Contains this structure” for a SMARTS substructure query."
        )
    return None, None, "Could not read that structure. Check the SMILES or the drawing."


def structure_matches(target: Chem.Mol, query: Chem.Mol, mode: str, kind: str) -> bool:
    if kind == "smarts":
        return target.HasSubstructMatch(query)

    query_heavy = query.GetNumHeavyAtoms()
    target_heavy = target.GetNumHeavyAtoms()
    if mode == "exact" and query_heavy != target_heavy:
        return False
    if mode == "contains" and target_heavy < query_heavy:
        return False

    chiral = has_stereo(query)
    if not target.HasSubstructMatch(query, useChirality=chiral):
        return False
    if mode == "exact":
        return query.HasSubstructMatch(target, useChirality=chiral)
    return True


def _highlight_indices(mol: Chem.Mol, center: str) -> list[int]:
    wanted = set()
    for token in str(center or "").split(","):
        token = token.strip()
        if token.isdigit():
            wanted.add(int(token))
    if not wanted:
        return []
    return [atom.GetIdx() for atom in mol.GetAtoms() if atom.GetAtomMapNum() in wanted]


def _prepare_drawing(smiles: str, center: str):
    if not smiles or smiles.strip().upper() == "ND":
        return None, [], {}
    mol = Chem.MolFromSmiles(smiles)
    if mol is None:
        return None, [], {}
    highlight = _highlight_indices(mol, center)
    for atom in mol.GetAtoms():
        atom.SetAtomMapNum(0)
    colors = {index: _HIGHLIGHT for index in highlight}
    return mol, highlight, colors


def _style_drawer(drawer, clear_background: bool) -> None:
    options = drawer.drawOptions()
    options.bondLineWidth = 2.0
    options.padding = 0.10
    options.clearBackground = clear_background
    if clear_background:
        options.backgroundColour = (1, 1, 1)


@lru_cache(maxsize=4096)
def depict(smiles: str, center: str) -> str | None:
    mol, highlight, colors = _prepare_drawing(smiles, center)
    if mol is None:
        return None
    drawer = rdMolDraw2D.MolDraw2DSVG(340, 230)
    _style_drawer(drawer, clear_background=False)
    radii = {index: 0.45 for index in highlight}
    drawer.DrawMolecule(
        mol,
        highlightAtoms=highlight,
        highlightAtomColors=colors,
        highlightAtomRadii=radii,
    )
    drawer.FinishDrawing()
    svg = drawer.GetDrawingText()
    svg = re.sub(r"<\?xml[^>]*\?>", "", svg).strip()
    return svg


@lru_cache(maxsize=4096)
def depict_png(smiles: str, center: str) -> bytes | None:
    mol, highlight, colors = _prepare_drawing(smiles, center)
    if mol is None:
        return None
    drawer = rdMolDraw2D.MolDraw2DCairo(280, 190)
    _style_drawer(drawer, clear_background=True)
    radii = {index: 0.45 for index in highlight}
    drawer.DrawMolecule(
        mol,
        highlightAtoms=highlight,
        highlightAtomColors=colors,
        highlightAtomRadii=radii,
    )
    drawer.FinishDrawing()
    png = drawer.GetDrawingText()
    if isinstance(png, str):
        png = png.encode("latin1")
    return png or None


def png_size(raw: bytes) -> tuple[int, int]:
    with Image.open(BytesIO(raw)) as image:
        return image.size


def stack_pngs(pngs: list[bytes]) -> bytes:
    """Place structure drawings one above another on a white background."""
    images = [Image.open(BytesIO(raw)).convert("RGBA") for raw in pngs if raw]
    if not images:
        return b""
    if len(images) == 1:
        out = BytesIO()
        images[0].convert("RGB").save(out, format="PNG")
        return out.getvalue()
    gap = 8
    width = max(image.width for image in images)
    height = sum(image.height for image in images) + gap * (len(images) - 1)
    canvas = Image.new("RGB", (width, height), "white")
    y = 0
    for image in images:
        canvas.paste(image, (0, y), image)
        y += image.height + gap
    out = BytesIO()
    canvas.save(out, format="PNG")
    return out.getvalue()
