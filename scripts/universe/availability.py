#!/usr/bin/env python3
"""Where each UCITS ETF may be offered to retail investors, and whether a French PEA can hold it.

Sources, all public:
  - ESMA's central database of cross-border marketing notifications (Regulation (EU) 2019/1156): for every UCITS,
    the EU and EEA countries where it is notified for marketing. Matched to our ISINs by the fund's LEI, then by name.
  - FINMA's list of foreign collective investment schemes approved for non-qualified investors in Switzerland.
  - Euronext's fund pages: "Eligible to PEA" or "Not eligible to PEA" for every fund listed in Paris.

Writes data/universe/registrations.csv.gz (isin, country, source, as_of) and data/universe/accounts.csv.gz
(isin, account, eligible, source, source_url, as_of). One request at a time, with an honest client name.
"""
import csv, datetime as dt, gzip, io, json, re, sys, time, unicodedata, urllib.parse, urllib.request
from pathlib import Path

OUT = Path("data/universe")
UA = "etf-intelligence-universe/1.0 (+https://github.com/DARYL-25/ETF)"
TODAY = dt.date.today().isoformat()
report = {}


def get(url, timeout=120):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


STOP = {"ucits", "etf", "etfs", "plc", "sicav", "icav", "fund", "funds", "the", "sa", "s", "a", "fcp", "ucits etf", "and", "de", "du", "des", "of", "acc", "dist", "inc", "c", "d", "class", "share", "shares", "namens", "anteile", "o", "n", "on", "usd", "eur", "gbp", "chf", "jpy", "hedged", "hdg", "h", "capitalisation", "distribution", "dr", "accumulating", "distributing"}


def norm(name):
    s = unicodedata.normalize("NFKD", name or "").encode("ascii", "ignore").decode().lower()
    s = s.replace("&", " and ").replace("s and p", "sp").replace("s&p", "sp")
    # An umbrella prefix such as "Vanguard Funds plc - " or "Amundi Index Solutions - " is not part of the fund's own name.
    s = re.sub(r"^.*?\b(plc|sicav|icav|solutions|funds)\s*[-–]\s*", "", s)
    return " ".join(t for t in re.split(r"[^a-z0-9]+", s) if t and t not in STOP)


universe = [r for r in csv.DictReader(gzip.open(OUT / "universe.csv.gz", "rt", encoding="utf-8")) if r["isin"] and r.get("ucits") == "t"]
names = {}
for r in universe:
    names.setdefault(r["isin"], set()).update(n for n in (norm(r["name"]), norm(r["issuer_name"])) if n)
details = OUT / "details.csv.gz"
if details.exists():
    by_key = {r["etf_key"]: r["isin"] for r in universe}
    for d in csv.DictReader(gzip.open(details, "rt", encoding="utf-8")):
        if d["etf_key"] in by_key and d.get("name"):
            names[by_key[d["etf_key"]]].add(norm(d["name"]))
lei_of = {}
for r in universe:
    if r["issuer_lei"]: lei_of.setdefault(r["issuer_lei"], set()).add(r["isin"])


def match_names(funds, label):
    """funds: list of (normalised name, domicile code, countries). Returns {isin: countries} for names that match."""
    by_dom = {}
    for name, dom, countries in funds:
        if len(name) >= 10 and len(name.split()) >= 2:
            by_dom.setdefault(dom, []).append((name, countries))
    for lst in by_dom.values():
        lst.sort(key=lambda x: -len(x[0]))
    out = {}
    for isin, ns in names.items():
        for name, countries in by_dom.get(isin[:2], []):
            # The register names the fund; our records name a share class of it, so the fund's name starts ours.
            if any(n == name or n.startswith(name + " ") for n in ns):
                out[isin] = countries
                break
    report[f"{label}_name_matches"] = len(out)
    return out


registrations = {}  # (isin, country) -> source


def esma():
    base = "https://registers.esma.europa.eu/solr/esma_registers_funds_cbdif/select"
    fields = "funds_lei,funds_national_name,funds_domicile_cou_code,funds_host_country_codes_2,funds_status_code_name"
    start, rows, docs = 0, 2000, []
    while True:
        q = urllib.parse.urlencode({"q": "type_s:parent AND funds_legal_framework_name:UCITS", "fl": fields, "rows": rows, "start": start, "wt": "json", "sort": "id asc"})
        data = json.loads(get(f"{base}?{q}"))
        batch = data["response"]["docs"]
        docs += batch
        start += rows
        if not batch or start >= data["response"]["numFound"]: break
        time.sleep(0.5)
    report["esma_funds"] = len(docs)
    by_lei, funds = 0, []
    for d in docs:
        if d.get("funds_status_code_name") not in (None, "Active"): continue
        hosts = [c for c in (d.get("funds_host_country_codes_2") or "").split(",") if re.fullmatch(r"[A-Z]{2}", c)]
        dom = d.get("funds_domicile_cou_code") or ""
        countries = set(hosts) | ({dom} if dom else set())
        if not countries: continue
        for isin in lei_of.get(d.get("funds_lei") or "", ()):
            for c in countries: registrations[(isin, c)] = "ESMA cross-border marketing register"
            by_lei += 1
        funds.append((norm(d.get("funds_national_name", "")), dom, countries))
    report["esma_lei_matches"] = by_lei
    done = {i for i, _ in registrations}
    for isin, countries in match_names(funds, "esma").items():
        if isin in done: continue
        for c in countries: registrations[(isin, c)] = "ESMA cross-border marketing register"


def finma():
    import pdfplumber
    blob = get("https://www.finma.ch/de/~/media/finma/dokumente/bewilligungstraeger/pdf/afetr.pdf?la=de")
    funds = []
    with pdfplumber.open(io.BytesIO(blob)) as pdf:
        for page in pdf.pages:
            for table in page.extract_tables():
                for row in table:
                    cells = [(c or "").replace("\n", " ").strip() for c in row]
                    # Name of the fund or sub-fund, name of the umbrella, FINMA ID, country, representative, flags.
                    if len(cells) < 4 or not re.fullmatch(r"[A-Z]{2}", cells[3] or ""): continue
                    for n in (cells[0], f"{cells[1]} {cells[0]}"):
                        if norm(n): funds.append((norm(n), cells[3], {"CH"}))
        if not funds:
            # No table structure: read the text lines instead, "<fund> <umbrella> <FINMA-ID> <country> <representative>".
            for page in pdf.pages:
                for line in (page.extract_text() or "").splitlines():
                    m = re.match(r"^(.+?)\s+(\d{4,8})\s+([A-Z]{2})\s", line)
                    if m and norm(m.group(1)): funds.append((norm(m.group(1)), m.group(3), {"CH"}))
            report["finma_text_rows"] = len(funds)
    report["finma_rows"] = len(funds)
    if funds:
        (OUT / "details").mkdir(parents=True, exist_ok=True)
        (OUT / "details" / "finma_sample.txt").write_text("\n".join(f"{d}\t{n}" for n, d, _ in funds[:200]))
    matched = match_names(funds, "finma")
    # The register line may carry the umbrella after the fund's name, so also take the longest of our names it starts with.
    by_dom = {}
    for isin, ns in names.items():
        for n in ns:
            if len(n) >= 10 and len(n.split()) >= 2: by_dom.setdefault(isin[:2], {}).setdefault(n, set()).add(isin)
    ordered = {d: sorted(v.items(), key=lambda x: -len(x[0])) for d, v in by_dom.items()}
    extra = 0
    for reg, dom, _ in funds:
        for n, isins in ordered.get(dom, []):
            if reg == n or reg.startswith(n + " "):
                for isin in isins:
                    if isin not in matched: matched[isin] = {"CH"}; extra += 1
                break
    report["finma_prefix_matches"] = extra
    for isin in matched:
        registrations[(isin, "CH")] = "FINMA list of approved foreign funds"


def euronext_pea():
    listings = set()
    for f in ("esma.csv.gz", "universe.csv.gz"):
        for r in csv.DictReader(gzip.open(OUT / f, "rt", encoding="utf-8")):
            if r.get("mic") == "XPAR" and r.get("isin"): listings.add(r["isin"])
    ucits = {r["isin"] for r in universe}
    out, failed = [], 0
    for isin in sorted(listings & ucits):
        url = f"https://live.euronext.com/en/ajax/getFactsheetInfoBlock/TRACK/{isin}-XPAR/fs_feessegmentation_block"
        try:
            text = re.sub(r"<[^>]+>", " ", get(url, timeout=30).decode("utf-8", "ignore"))
        except Exception:
            failed += 1
            continue
        if re.search(r"Not eligible to PEA", text, re.I): out.append((isin, False, url))
        elif re.search(r"Eligible to PEA", text, re.I): out.append((isin, True, url))
        time.sleep(0.4)
    report.update(euronext_paris_listings=len(listings & ucits), euronext_pea_yes=sum(1 for _, e, _ in out if e), euronext_pea_no=sum(1 for _, e, _ in out if not e), euronext_failed=failed)
    return out


for name, job in (("esma", esma), ("finma", finma)):
    try:
        job()
    except Exception as e:  # One register being down must not lose the others.
        report[f"{name}_error"] = repr(e)[:300]
        print(f"{name} failed: {e}", file=sys.stderr)
try:
    pea = euronext_pea()
except Exception as e:
    report["euronext_error"] = repr(e)[:300]
    pea = []

report["registrations"] = len(registrations)
report["registered_isins"] = len({i for i, _ in registrations})
with gzip.open(OUT / "registrations.csv.gz", "wt", newline="", encoding="utf-8") as fh:
    w = csv.writer(fh)
    w.writerow(["isin", "country", "source", "as_of"])
    for (isin, country), source in sorted(registrations.items()):
        w.writerow([isin, country, source, TODAY])
if pea:
    with gzip.open(OUT / "accounts.csv.gz", "wt", newline="", encoding="utf-8") as fh:
        w = csv.writer(fh)
        w.writerow(["isin", "account", "eligible", "source", "source_url", "as_of"])
        for isin, eligible, url in pea:
            w.writerow([isin, "fr_pea", "t" if eligible else "f", "Euronext Paris", url.replace("/ajax/getFactsheetInfoBlock/TRACK/", "/product/etfs/").replace("/fs_feessegmentation_block", ""), TODAY])
(OUT / "availability_report.json").write_text(json.dumps(report, indent=2))
print(json.dumps(report, indent=2))
if not registrations and not pea: sys.exit("Nothing found in any register.")
