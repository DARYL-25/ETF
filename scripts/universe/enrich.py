#!/usr/bin/env python3
"""Fills the country of holdings that the issuer's file leaves out, from the same fund's own SEC N-PORT report,
and keeps different companies with look-alike names apart. Runs after holdings.py, nport.py or nport_live.py,
and before classify.py.

Why: several US issuers (State Street, ARK, Global X, KraneShares, Direxion) publish daily holdings without a
country. Every US fund also reports each position's country of investment to the SEC (Form N-PORT). Matching a
holding to the same fund's report is reliable: the two lists describe the same portfolio. Matching across funds by
name is not (APA Group, Australia, is not APA Corporation, United States), so it is never used for countries.

  1. For each fund in data/holdings/holdings.csv.gz, the reference is its rows in sec_positions.csv.gz.
  2. A holding without a country takes the country of the reference position with the same ISIN, else CUSIP,
     else SEDOL, else the same cleaned name when only one position in that fund has it, else the same first
     ten characters of the name when that is unique on both sides. country_source records "SEC N-PORT <date>".
  3. A name key used by companies in different countries is split: rows whose country is not the most common
     one for that key get the key plus the country code, when they share no identifier with those rows and
     their names really differ (APA GROUP and APA CORP do; "Linde plc" and "LINDE PLC" do not, so a company
     two sources place in different countries stays one security).

Nothing is filled when no match is certain. Report: data/holdings/enrich_report.json."""
import csv, gzip, io, json, sys
from collections import Counter, defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from nport_common import COUNTRY, H, HOLD_HEADER, read_positions

CODE = {name: code for code, name in COUNTRY.items() if name}
FILES = [H / "holdings.csv.gz", H / "sec_holdings.csv.gz", H / "factsheet_holdings.csv.gz"]
NO_COUNTRY = {"", "-", "--", "N/A", "Other", "Unassigned"}
report = {"filled": {}, "funds_without_reference": []}


def read(path):
    with gzip.open(path, "rt", encoding="utf-8") as fh: return list(csv.DictReader(fh))


def write(path, rows):
    buf = io.StringIO(); w = csv.DictWriter(buf, HOLD_HEADER, restval="", extrasaction="ignore"); w.writeheader(); w.writerows(rows)
    path.write_bytes(gzip.compress(buf.getvalue().encode("utf-8"), mtime=0))


def unique_index(items, key_of):
    """{key: item} for keys that occur exactly once."""
    seen = defaultdict(list)
    for it in items:
        k = key_of(it)
        if k: seen[k].append(it)
    return {k: v[0] for k, v in seen.items() if len(v) == 1}


tables = {p: read(p) for p in FILES if p.exists()}
positions = read_positions()
P = {"isin": 5, "cusip": 6, "sedol": 7, "key": 3, "country": 8, "as_of": 1}

# 1-2. Countries from the fund's own N-PORT report.
if H / "holdings.csv.gz" in tables:
    rows = tables[H / "holdings.csv.gz"]
    for r in rows:  # a country the issuer stated is labelled as such
        if r.get("country") in NO_COUNTRY: r["country"] = ""
        if r["country"] and not r.get("country_source"): r["country_source"] = "issuer file"
    by_fund = defaultdict(list)
    for r in rows: by_fund[r["etf_key"]].append(r)
    for key, hold in by_fund.items():
        missing = [r for r in hold if not r["country"] and r.get("asset_class") not in ("Cash", "Derivative")]
        if not missing: continue
        ref = positions.get(key)
        if not ref:
            report["funds_without_reference"].append(key); continue
        idx = {kind: unique_index(ref, lambda p, i=P[kind]: p[i]) for kind in ("isin", "cusip", "sedol", "key")}
        prefix_ref = unique_index(ref, lambda p: p[3][:10] if len(p[3]) >= 6 else "")
        prefix_hold = Counter(r["holding_key"][:10] for r in hold)
        filled = Counter()
        for r in missing:
            hit, how = None, ""
            for kind in ("isin", "cusip", "sedol"):
                v = (r.get(kind) or "").upper()
                if v and v in idx[kind]: hit, how = idx[kind][v], kind; break
            if not hit and r["holding_key"] in idx["key"]: hit, how = idx["key"][r["holding_key"]], "name"
            p10 = r["holding_key"][:10]
            if not hit and len(r["holding_key"]) >= 6 and prefix_hold[p10] == 1 and p10 in prefix_ref: hit, how = prefix_ref[p10], "name start"
            if hit:
                r["country"], r["country_source"] = hit[P["country"]], f"SEC N-PORT {hit[P['as_of']]}"
                filled[how] += float(r["weight"] or 0)
        total = sum(float(r["weight"] or 0) for r in hold)
        with_country = sum(float(r["weight"] or 0) for r in hold if r["country"])
        report["filled"][key] = {**{k: round(v, 2) for k, v in filled.items()}, "country_coverage_pct": round(100 * with_country / total, 1) if total else 0}

# 3. Different companies behind one name key.
NOISE = {"THE", "SP", "SPON", "SPONSORED", "ADR", "ADRS", "ADS", "GDR", "GDRS", "REG", "REGS", "S", "NEW", "COMMON", "STOCK", "SHS", "SHARES", "SHARE",
         "CLASS", "CL", "A", "B", "C", "H", "ORD", "NPV", "PREF", "UNSP", "UNSPONSORED", "DR", "REPSTG", "EACH", "REP", "NV", "SA", "CO"}
SAME = {"LIMITED": "LTD", "CORPORATION": "CORP", "INCORPORATED": "INC", "COMPANY": "CO", "AKTIENGESELLSCHAFT": "AG", "HOLDINGS": "HOLDING", "GRP": "GROUP"}
def tokens(name):
    n = name.upper().replace("P.L.C.", "PLC").replace("PUBLIC LIMITED COMPANY", "PLC")
    return {SAME.get(t, t) for t in "".join(ch if ch.isalnum() else " " for ch in n).split() if t not in NOISE and not t.isdigit()}
def same_name(a, b):
    ta, tb = tokens(a), tokens(b)
    return bool(ta and tb) and (ta <= tb or tb <= ta)
by_key = defaultdict(list)
EQUITY = {"", "Equity", "Preferred equity", "Real estate"}
for rows in tables.values():
    for r in rows:
        if r.get("country") and r["country"] not in NO_COUNTRY and r.get("asset_class", "") in EQUITY and not r["holding_key"].startswith("|"):
            by_key[r["holding_key"]].append(r)
split = 0
for k, rs in by_key.items():
    funds_by_country = Counter(country for country, _fund in {(r["country"], r["etf_key"]) for r in rs})
    # Only a United States company and a foreign one sharing a key are split: that is where look-alike names
    # meet (APA, EQT). Two foreign countries for one name are far more often one company placed differently.
    if len(funds_by_country) < 2 or "United States" not in funds_by_country: continue
    main = funds_by_country.most_common(1)[0][0]
    main_ids = {(r.get(t) or "").upper() for r in rs if r["country"] == main for t in ("isin", "cusip", "sedol")} - {""}
    for r in rs:
        if r["country"] == main or (main != "United States" and r["country"] != "United States"): continue
        if {(r.get(t) or "").upper() for t in ("isin", "cusip", "sedol")} & main_ids: continue
        if any(same_name(r["name"], m["name"]) for m in rs if m["country"] == main): continue
        new = f"{k[:19]}~{CODE.get(r['country'], r['country'][:2].upper())}"
        if len(report.setdefault("split_examples", [])) < 60: report["split_examples"].append(f"{r['name']} ({r['country']}) vs {[m['name'] for m in rs if m['country'] == main][0]} ({main})")
        r["holding_key"] = new; split += 1
report["keys_split"] = split

for p, rows in tables.items():
    # Two rows of one fund that now share a key (rare) are merged by weight.
    seen, out = {}, []
    for r in rows:
        kk = (r["etf_key"], r["holding_key"])
        if kk in seen: seen[kk]["weight"] = str(round(float(seen[kk]["weight"] or 0) + float(r["weight"] or 0), 4)); continue
        seen[kk] = r; out.append(r)
    write(p, out)

cov = [v["country_coverage_pct"] for v in report["filled"].values()]
report["summary"] = {"funds_checked": len(report["filled"]), "funds_without_reference": len(report["funds_without_reference"]),
                     "median_country_coverage_pct": sorted(cov)[len(cov) // 2] if cov else None}
(H / "enrich_report.json").write_text(json.dumps(report, indent=1))
print(json.dumps(report["summary"]), "keys split:", split)
