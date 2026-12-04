"""Shared by nport.py (SEC quarterly bulk data sets) and nport_live.py (each N-PORT filing as EDGAR publishes it)."""
import csv, gzip, io, re
from pathlib import Path

H = Path("data/holdings")
KEEP, MIN_WEIGHT = 150, 0.05  # holdings kept per fund, largest first, and the smallest weight kept
# isin, cusip and sedol as the source gives them (validated); country_source says who stated the country.
# sector_source: "" when the source gave the sector, else how classify.py inferred it (recomputed every run).
HOLD_HEADER = ["etf_key", "holding_key", "name", "ticker", "weight", "sector", "country", "asset_class", "isin", "cusip", "sedol", "country_source", "sector_source"]
SUM_HEADER = ["etf_key", "as_of", "n_holdings", "kept", "covered_pct", "source", "source_url", "published_at", "retrieved_at", "frequency", "data_status", "raw_sha256"]
SOURCE = "SEC N-PORT"
# For funds whose holdings come from the issuer's own file: what the fund's latest N-PORT says about each
# position (identifiers and country of investment). Used only to fill a country the issuer file leaves out,
# by matching positions within the same fund. Never shown as holdings.
POS_HEADER = ["etf_key", "as_of", "accession", "holding_key", "name", "isin", "cusip", "sedol", "country", "weight"]
POSITIONS = H / "sec_positions.csv.gz"

try:
    import pycountry
    COUNTRY = {c.alpha_2: getattr(c, "common_name", None) or c.name for c in pycountry.countries}
except ImportError:
    COUNTRY = {}
COUNTRY.update({"US": "United States", "GB": "United Kingdom", "KR": "Korea", "TW": "Taiwan", "RU": "Russia", "VN": "Vietnam", "IR": "Iran", "CZ": "Czech Republic", "HK": "Hong Kong", "MO": "Macau", "TR": "Turkey", "BO": "Bolivia", "VE": "Venezuela", "TZ": "Tanzania", "MD": "Moldova", "SY": "Syria", "LA": "Laos", "KP": "North Korea", "PS": "Palestine", "XX": ""})
ASSET = {"EC": "Equity", "EP": "Preferred equity", "DBT": "Fixed income", "ABS-MBS": "Fixed income", "ABS-ASBS": "Fixed income", "ABS-CBDO": "Fixed income", "ABS-O": "Fixed income",
         "LON": "Loan", "STIV": "Cash", "RF": "Fund", "RE": "Real estate", "COMM": "Commodity", "SN": "Structured note",
         "DCO": "Derivative", "DCR": "Derivative", "DE": "Derivative", "DFE": "Derivative", "DIR": "Derivative", "DO": "Derivative", "OTHER": "Other"}


# What a bond is, from the issuer type N-PORT reports for every position; used as its "sector".
DEBT = {"DBT", "ABS-MBS", "ABS-ASBS", "ABS-CBDO", "ABS-O", "LON", "SN"}
BOND_SECTOR = {"UST": "Government bonds", "USGA": "Government bonds", "USGSE": "Government bonds", "NUSS": "Government bonds",
               "MUN": "Municipal bonds", "CORP": "Corporate bonds"}


def bond_sector(asset, issuer):
    if asset in ("STIV",): return "Cash"
    if asset and asset.startswith("ABS"): return "Securitised"
    if asset in DEBT: return BOND_SECTOR.get(issuer or "", "")
    return ""


def holding_key(name):
    clean = re.sub(r"\b(INC|INCORPORATED|CORP|CORPORATION|CO|COMPANY|PLC|LTD|LIMITED|SA|AG|NV|SE|ASA|AB|OYJ|SPA|HOLDINGS?|GROUP|CLASS|CL|ORD|REG|SHS|ADR|THE|AND|COM)\b", "", re.sub(r"[^A-Z0-9 ]", " ", name.upper().replace(".COM", "COM")))
    return re.sub(r"[^A-Z0-9]", "", clean)[:22]


def fund_rows(key, positions):
    """Holdings rows for one ETF from one report's positions: same security merged, largest first, small ones dropped.
    positions: dicts with name, weight, country (code or name), asset (N-PORT category code), id."""
    merged = {}
    for p in positions:
        k = holding_key(p["name"]) or f"|{p['id']}"
        if k in merged: merged[k]["weight"] += p["weight"]
        else: merged[k] = dict(p, key=k)
    rows = sorted((h for h in merged.values() if h["weight"] > 0), key=lambda h: -h["weight"])
    kept = [h for h in rows if h["weight"] >= MIN_WEIGHT][:KEEP]
    out = []
    for h in kept:
        country = COUNTRY.get((h.get("country") or "").upper(), h.get("country") or "")[:40]
        out.append([key, h["key"], h["name"][:80], "", round(h["weight"], 4), bond_sector(h.get("asset"), h.get("issuer")), country,
                    ASSET.get(h.get("asset") or "", h.get("asset") or "")[:24], clean_id(h.get("isin"), "isin"), clean_id(h.get("cusip"), "cusip"),
                    clean_id(h.get("sedol"), "sedol"), SOURCE if country else ""])
    return out, len(rows), round(sum(h["weight"] for h in kept), 2)


def clean_id(v, kind):
    """An identifier as N-PORT or an issuer writes it, or "" when it is a placeholder (N/A, zeros) or malformed."""
    v = re.sub(r"[^A-Z0-9]", "", (v or "").upper())
    if not v or set(v) <= {"0", "9"} or v in ("NA", "NONE"): return ""
    if kind == "isin": return v if re.fullmatch(r"[A-Z]{2}[A-Z0-9]{9}\d", v) and isin_ok(v) else ""
    if kind == "cusip": return v if len(v) == 9 else ""
    if kind == "sedol": return v if len(v) == 7 else ""
    return v


def isin_ok(isin):
    """The ISIN check digit (Luhn over letters expanded to numbers)."""
    digits = "".join(str(int(c, 36)) for c in isin[:-1])
    total = 0
    for i, d in enumerate(reversed(digits)):
        n = int(d) * (2 if i % 2 == 0 else 1)
        total += n // 10 + n % 10
    return (10 - total % 10) % 10 == int(isin[-1])


def reference_rows(key, date, accession, positions):
    """One fund's N-PORT positions as country references: identifiers, name and country, largest first."""
    out = []
    for p in sorted(positions, key=lambda p: -(p.get("weight") or 0)):
        country = COUNTRY.get((p.get("country") or "").upper(), p.get("country") or "")
        if not country or not p.get("name"): continue
        out.append([key, date, accession, holding_key(p["name"]), p["name"][:80], clean_id(p.get("isin"), "isin"), clean_id(p.get("cusip"), "cusip"),
                    clean_id(p.get("sedol"), "sedol"), country[:40], round(p.get("weight") or 0, 4)])
    return out


def read_positions():
    """{etf_key: [rows]} from the country reference file."""
    out = {}
    if POSITIONS.exists():
        for r in csv.reader(gzip.open(POSITIONS, "rt", encoding="utf-8")):
            if r and r[0] != "etf_key": out.setdefault(r[0], []).append(r)
    return out


def write_positions(positions):
    write_gz(POSITIONS, POS_HEADER, (r for key in sorted(positions) for r in positions[key]))


def read_sec_files():
    """The current SEC holdings files: {etf_key: summary row dict}, {etf_key: [holding rows]}."""
    summary, holdings = {}, {}
    if (H / "sec_summary.csv.gz").exists():
        summary = {r["etf_key"]: r for r in csv.DictReader(gzip.open(H / "sec_summary.csv.gz", "rt", encoding="utf-8"))}
    if (H / "sec_holdings.csv.gz").exists():
        for r in csv.reader(gzip.open(H / "sec_holdings.csv.gz", "rt", encoding="utf-8")):
            if r and r[0] != "etf_key": holdings.setdefault(r[0], []).append(r)
    return summary, holdings


def write_gz(path, header, rows):
    """A gzipped CSV with a fixed timestamp, so an unchanged file gives an unchanged commit."""
    buf = io.StringIO(); w = csv.writer(buf); w.writerow(header); w.writerows(rows)
    path.write_bytes(gzip.compress(buf.getvalue().encode("utf-8"), mtime=0))


def write_sec_files(summary, holdings):
    pad = lambda r: list(r) + [""] * (len(HOLD_HEADER) - len(r)) if len(r) < len(HOLD_HEADER) else list(r)
    write_gz(H / "sec_holdings.csv.gz", HOLD_HEADER, (pad(r) for key in sorted(holdings) if key in summary for r in sorted(holdings[key])))
    write_gz(H / "sec_summary.csv.gz", SUM_HEADER, ([summary[key].get(c, "") for c in SUM_HEADER] for key in sorted(summary) if holdings.get(key)))
