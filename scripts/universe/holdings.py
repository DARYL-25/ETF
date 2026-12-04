#!/usr/bin/env python3
"""Full holdings for ETFs whose issuer or exchange publishes them as a file to any plain request: State Street (US and Europe), ARK, Direxion, Global X, KraneShares, Betashares (Australia) and the Shanghai Stock Exchange.
Writes data/holdings/holdings.csv.gz (one row per ETF and holding) and summary.csv.gz (one row per ETF).
Holdings under 0.02% of the fund are dropped and at most 800 are kept per fund, largest first; the summary
records how many the fund has and what share of it the kept rows cover. One request at a time."""
import csv, datetime as dt, gzip, io, json, os, re, time, urllib.error, urllib.request
from pathlib import Path
import sys
sys.path.insert(0, str(Path(__file__).resolve().parent))
from provenance import PROV_FIELDS, RETRIEVED_AT, RawStore, append_snapshots, status_for
from nport_common import HOLD_HEADER, clean_id

UA = {"User-Agent": "etf-intelligence-universe/1.0 (+https://github.com/DARYL-25/ETF)"}
U, H = Path("data/universe"), Path("data/holdings")
H.mkdir(parents=True, exist_ok=True)
LIMIT = int(os.environ.get("HOLDINGS_LIMIT", "5000"))
PROBE = os.environ.get("PROBE") == "1"
universe = list(csv.DictReader(gzip.open(U / "universe.csv.gz", "rt", encoding="utf-8")))
by_isin = {r["isin"]: r for r in universe if r["isin"]}
by_us_ticker = {r["ticker"]: r for r in universe if r["ticker"] and r["source"] == "us"}
report, probe = {"on": dt.date.today().isoformat()}, {}
raw = RawStore()
ONLY = {x.strip() for x in os.environ.get("HOLDINGS_ONLY", "").split(",") if x.strip()}  # run some sources only, e.g. "shanghai"
# How often each source publishes (blueprint 3.2). All of these publish each business day.
FREQUENCY = {"State Street": "daily", "ARK Invest": "daily", "Direxion": "daily", "Global X": "daily", "KraneShares": "daily", "Betashares": "daily", "Shanghai Stock Exchange": "daily", "iShares": "daily"}
holdings, summary = {}, {}

def get(url, timeout=60, referer=None):
    headers = {**UA, "Accept": "text/csv,application/json,*/*"}
    if referer: headers["Referer"] = referer
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=timeout) as r:
            data = r.read()
            raw.keep(url, data)
            return data
    except urllib.error.HTTPError as e:
        if PROBE and "error_body" not in probe: probe["error_body"] = {"url": url, "code": e.code, "headers": dict(e.headers.items()), "body": (lambda b: (gzip.decompress(b) if b[:2] == b"\x1f\x8b" else b)[:600].decode("utf-8", "replace"))(e.read())}
        raise

def num(v):
    try: return float(str(v).replace(",", "").replace("%", "").strip())
    except ValueError: return None

SUFFIX = re.compile(r"\b(INC|INCORPORATED|CORP|CORPORATION|CO|COMPANY|PLC|LTD|LIMITED|SA|AG|NV|SE|ASA|AB|OYJ|SPA|HOLDINGS?|GROUP|CLASS|CL|ORD|REG|SHS|ADR|THE|AND|COM)\b")
def holding_key(isin, ticker, name):
    """One key for a security whichever issuer reports it: the cleaned start of its name. Issuers identify
    holdings differently (ISIN in Europe, ticker and CUSIP in the US), and the name is what they share.
    Two securities whose cleaned names start alike would merge, which is rare among a fund's holdings."""
    clean = re.sub(r"[^A-Z0-9]", "", SUFFIX.sub("", re.sub(r"[^A-Z0-9 ]", " ", name.upper().replace(".COM", "COM"))))
    return clean[:22] or (isin or ticker or "?")

def store(key, as_of, rows, source, url):
    rows = [r for r in rows if r["weight"] is not None and r["weight"] > 0]
    if len(rows) < 1: return False
    rows.sort(key=lambda r: -r["weight"])
    total = sum(r["weight"] for r in rows)
    if not 50 <= total <= 250: return False  # Not a weights column, or a leveraged fund's notional view.
    kept = [r for r in rows if r["weight"] >= 0.02][:800]
    merged = {}
    for r in kept:
        k = holding_key(r.get("isin", ""), r.get("ticker", ""), r["name"])
        if k in merged: merged[k]["weight"] += r["weight"]
        else:
            country = (r.get("country") or "").strip()[:40]
            if country in ("-", "--", "N/A", "Other", "Unassigned"): country = ""
            merged[k] = {"etf_key": key, "holding_key": k, "name": r["name"][:80], "ticker": (r.get("ticker") or "")[:16], "weight": r["weight"], "sector": r.get("sector", "")[:40],
                         "country": country, "asset_class": r.get("asset_class", "")[:24], "isin": clean_id(r.get("isin"), "isin"), "cusip": clean_id(r.get("cusip"), "cusip"),
                         "sedol": clean_id(r.get("sedol"), "sedol"), "country_source": source if country else ""}
    holdings[key] = [{**m, "weight": round(m["weight"], 4)} for m in merged.values()]
    freq = FREQUENCY.get(source, "daily")
    summary[key] = {"etf_key": key, "as_of": as_of, "n_holdings": len(rows), "kept": len(merged), "covered_pct": round(sum(m["weight"] for m in merged.values()), 2), "source": source, "source_url": url,
                    "published_at": "", "retrieved_at": RETRIEVED_AT, "frequency": freq, "data_status": status_for(as_of, freq), "raw_sha256": raw.by_url.get(url, "")}
    return True

def parse_date(s):
    for f in ("%d/%b/%Y", "%b %d, %Y", "%d-%b-%Y", "%Y-%m-%d", "%d %b %Y", "%m/%d/%Y"):
        try: return dt.datetime.strptime(s.strip().strip('"'), f).date().isoformat()
        except ValueError: pass
    return ""

def ishares():
    """Not run. The holdings file answers \"Unknown site\" unless the request carries the site's entry cookies,
    which are set when a visitor accepts its terms. We do not accept terms on a visitor's behalf."""
    ok = failed = 0
    for label, query in (("uk", "country=gb&language=en&siteName=ishares-uk&userType=individual"), ("us", "country=us&language=en&siteName=ishares&userType=individual")):
        try:
            data = json.loads(get(f"https://www.ishares.com/varnish-api/blk-product-screener-server/api/v1/product-screener/product-data?{query}"))
        except Exception as e:
            report[f"ishares_{label}"] = f"{type(e).__name__}: {e}"[:150]; continue
        funds = [f for f in data.values() if "etf" in (f.get("productView") or [])]
        if PROBE: probe[f"ishares_{label}_fields"] = sorted(funds[0].keys())[:120] if funds else []
        seen = set()
        for f in funds:
            u = by_isin.get(f.get("isin")) or by_us_ticker.get(f.get("localExchangeTicker"))
            page = f.get("productPageUrl")
            # Share classes of one fund share a portfolio, so one file serves them all.
            if not u or not page or ok + failed >= LIMIT: continue
            pid = f.get("portfolioId") or page
            url = f"https://www.ishares.com{page}/latest-holdings.csv"
            if pid in seen and seen is not None:
                first = shared.get(pid)
                if first and first in holdings:
                    holdings[u["etf_key"]] = [{**h, "etf_key": u["etf_key"]} for h in holdings[first]]
                    summary[u["etf_key"]] = {**summary[first], "etf_key": u["etf_key"]}
                continue
            seen.add(pid)
            try:
                time.sleep(0.8)
                text = get(url, referer="https://www.ishares.com" + page).decode("utf-8-sig", "replace")
                lines = text.splitlines()
                if PROBE and len(probe) < 6: probe[u["etf_key"]] = [l[:260] for l in lines[:9]]
                head = next(i for i, l in enumerate(lines[:40]) if "Weight (%)" in l)
                as_of = next((parse_date(l.split(",", 1)[1]) for l in lines[:head] if l.lower().startswith(("fund holdings as of", "holdings as of")) and "," in l), "")
                rows = []
                for r in csv.DictReader(io.StringIO("\n".join(lines[head:]))):
                    if not r.get("Name") or r.get("Weight (%)") in (None, ""): continue
                    rows.append({"name": r["Name"].strip(), "ticker": (r.get("Ticker") or r.get("Issuer Ticker") or "").strip(), "isin": (r.get("ISIN") or "").strip(), "weight": num(r["Weight (%)"]), "sector": (r.get("Sector") or "").strip(), "country": (r.get("Location") or r.get("Location of Risk") or "").strip(), "asset_class": (r.get("Asset Class") or "").strip()})
                if store(u["etf_key"], as_of, rows, "iShares", "https://www.ishares.com" + page):
                    ok += 1; shared[pid] = u["etf_key"]
                else: failed += 1
            except Exception as e:
                failed += 1
                if failed <= 3: report.setdefault("ishares_errors", []).append(f"{u['etf_key']}: {type(e).__name__}: {e}"[:160])
            if PROBE and ok + failed >= 4: break
    report["ishares"] = {"ok": ok, "failed": failed}

shared = {}

def ssga_us():
    import openpyxl
    ok = failed = 0
    try:
        data = json.loads(get("https://www.ssga.com/bin/v1/ssmp/fund/fundfinder?country=us&language=en&role=intermediary&product=etfs&ui=fund-finder"))
    except Exception as e:
        report["ssga_us"] = f"{type(e).__name__}: {e}"[:150]; return
    for f in data["data"]["funds"]["etfs"]["datas"]:
        ticker = re.sub(r"[^A-Z.]", "", f.get("fundTicker", ""))
        u = by_us_ticker.get(ticker)
        if not u or f.get("domicile") != "US" or ok + failed >= LIMIT: continue
        url = f"https://www.ssga.com/library-content/products/fund-data/etfs/us/holdings-daily-us-en-{ticker.lower()}.xlsx"
        try:
            time.sleep(0.8)
            ws = openpyxl.load_workbook(io.BytesIO(get(url)), read_only=True, data_only=True).worksheets[0]
            ws.reset_dimensions()
            table = [[str(c).strip() if c is not None else "" for c in r] for r in ws.iter_rows(values_only=True)]
            if PROBE and "ssga_sample" not in probe: probe["ssga_sample"] = [r[:9] for r in table[:8]]
            head = next(i for i, r in enumerate(table[:15]) if "Weight" in r and "Name" in r)
            col = {n: i for i, n in enumerate(table[head])}
            as_of = next((parse_date(re.sub(r"^As of\s*", "", c)) for r in table[:head] for c in r if c.startswith("As of")), "")
            rows = []
            for r in table[head + 1:]:
                if len(r) <= col["Weight"] or not r[col["Name"]] or num(r[col["Weight"]]) is None: continue
                rows.append({"name": r[col["Name"]], "ticker": r[col["Ticker"]] if "Ticker" in col else "", "isin": r[col["ISIN"]] if "ISIN" in col else "",
                             "cusip": r[col["Identifier"]] if "Identifier" in col else "", "sedol": r[col["SEDOL"]] if "SEDOL" in col else "", "weight": num(r[col["Weight"]]), "sector": r[col["Sector"]] if "Sector" in col else "", "country": "", "asset_class": ""})
            if store(u["etf_key"], as_of, rows, "State Street", "https://www.ssga.com" + f.get("fundUri", "")): ok += 1
            else: failed += 1
        except Exception as e:
            failed += 1
            if failed <= 3: report.setdefault("ssga_errors", []).append(f"{ticker}: {type(e).__name__}: {e}"[:160])
    report["ssga_us"] = {"ok": ok, "failed": failed}

def spdr_eu():
    """State Street's European funds. The product list gives each fund's ticker, which names its holdings file."""
    import openpyxl
    ws = openpyxl.load_workbook(io.BytesIO(get("https://www.ssga.com/library-content/products/fund-data/etfs/emea/spdr-product-data-ie-en.xlsx")), read_only=True, data_only=True).worksheets[0]
    ws.reset_dimensions()
    table = [[str(c).strip() if c is not None else "" for c in r] for r in ws.iter_rows(values_only=True)]
    head = next(i for i, r in enumerate(table[:12]) if "ISIN" in r)
    col = {n: i for i, n in enumerate(table[head]) if n}
    # Listing tickers sit three rows deep: exchange, currency, then "Ticker". A fund's holdings file is named after one of them.
    ticker_cols = [i for i, c in enumerate(table[head + 2]) if c == "Ticker"]
    ok = failed = 0
    tried = []
    for r in table[head + 3:]:
        u = by_isin.get(r[col["ISIN"]]) if len(r) > col["ISIN"] else None
        if not u or u["etf_key"] in summary or ok + failed >= LIMIT: continue
        codes = [r[i] for i in ticker_cols if i < len(r) and r[i] not in ("", "-")]
        codes.sort(key=lambda c: (not c.endswith(" GY"), not c.endswith(" LN")))
        if not codes: continue
        code = re.sub(r"[^a-z0-9]+", "-", codes[0].lower()).strip("-")
        url = f"https://www.ssga.com/library-content/products/fund-data/etfs/emea/holdings-daily-emea-en-{code}.xlsx"
        try:
            time.sleep(0.8)
            w2 = openpyxl.load_workbook(io.BytesIO(get(url)), read_only=True, data_only=True).worksheets[0]
            w2.reset_dimensions()
            t2 = [[str(c).strip() if c is not None else "" for c in x] for x in w2.iter_rows(values_only=True)]
            if "spdr_eu_sample" not in probe: probe["spdr_eu_sample"] = [x[:12] for x in t2[:8]]
            h2 = next(i for i, x in enumerate(t2[:15]) if any(c.startswith("Security Name") or c == "Name" for c in x))
            c2 = {n: i for i, n in enumerate(t2[h2])}
            pick = lambda *names: next((c2[n] for n in names if n in c2), None)
            name, weight, isin, sector, country = pick("Security Name", "Name"), pick("Percent of Fund", "Weight"), pick("ISIN"), pick("Sector Classification", "Sector"), pick("Trade Country Name", "Country")
            as_of = next((d for d in (parse_date(m.group(0)) for x in t2[:h2] for c in x for m in [re.search(r"\d{1,2}[-/ ][A-Za-z]{3}[-/ ]\d{4}|\d{4}-\d\d-\d\d", c)] if m) if d), "")
            rows = [{"name": x[name], "ticker": "", "isin": x[isin] if isin is not None else "", "weight": num(x[weight]), "sector": x[sector] if sector is not None else "", "country": x[country] if country is not None else "", "asset_class": ""} for x in t2[h2 + 1:] if len(x) > weight and x[name] and num(x[weight]) is not None]
            if store(u["etf_key"], as_of, rows, "State Street", url): ok += 1
            else: failed += 1
        except Exception as e:
            failed += 1
            if len(tried) < 4: tried.append(f"{code}: {type(e).__name__}: {e}"[:120])
        if failed >= 6 and ok == 0: break  # The address pattern is wrong, so stop asking.
    report["spdr_eu"] = {"ok": ok, "failed": failed, "errors": tried}

def csv_fund(key, text, source, url, name_col, weight_col, ticker_col, date_col, scale=1.0, as_of=""):
    """Reads one fund's holdings from a CSV whose header row contains the given column names."""
    lines = text.splitlines()
    head = next(i for i, l in enumerate(lines[:20]) if name_col in l and weight_col in l)
    rows = []
    for r in csv.DictReader(io.StringIO("\n".join(lines[head:]))):
        r = {(k or "").strip(): (v or "").strip() for k, v in r.items() if isinstance(v, str)}
        w = num(r.get(weight_col, ""))
        if not r.get(name_col) or w is None: continue
        as_of = as_of or parse_date(r.get(date_col, "").split(" ")[0])
        ids = {k.lower(): v for k, v in r.items()}
        rows.append({"name": r[name_col], "ticker": r.get(ticker_col, ""), "isin": ids.get("isin", ""), "cusip": ids.get("cusip") or ids.get("security identifier") or "",
                     "sedol": ids.get("sedol", ""), "weight": w * scale, "sector": "", "country": "", "asset_class": ""})
    return store(key, as_of, rows, source, url)

ARK_FILES = {"ARKK": "ARK_INNOVATION_ETF_ARKK", "ARKQ": "ARK_AUTONOMOUS_TECH._&_ROBOTICS_ETF_ARKQ", "ARKW": "ARK_NEXT_GENERATION_INTERNET_ETF_ARKW", "ARKG": "ARK_GENOMIC_REVOLUTION_ETF_ARKG",
             "ARKF": "ARK_FINTECH_INNOVATION_ETF_ARKF", "ARKX": "ARK_SPACE_EXPLORATION_&_INNOVATION_ETF_ARKX", "PRNT": "THE_3D_PRINTING_ETF_PRNT", "IZRL": "ARK_ISRAEL_INNOVATIVE_TECHNOLOGY_ETF_IZRL"}

def ark():
    """ARK publishes one CSV per fund, named after the fund."""
    ok = failed = 0; errors = []
    for ticker, stem in ARK_FILES.items():
        u = by_us_ticker.get(ticker)
        if not u or not u["name"].upper().startswith(("ARK ", "THE 3D")): continue
        url = f"https://assets.ark-funds.com/fund-documents/funds-etf-csv/{stem}_HOLDINGS.csv"
        try:
            time.sleep(1)
            if csv_fund(u["etf_key"], get(url).decode("utf-8-sig", "replace"), "ARK Invest", url, "company", "weight (%)", "ticker", "date"): ok += 1
            else: failed += 1
        except Exception as e:
            failed += 1; errors.append(f"{ticker}: {type(e).__name__}: {e}"[:100])
    report["ark"] = {"ok": ok, "failed": failed, "errors": errors[:4]}

def direxion():
    """Direxion publishes one CSV per fund, named after its ticker. Weights there are the securities the fund
    holds directly; a leveraged fund's swaps are not in it, so funds whose weights do not add up are skipped."""
    ok = failed = 0; errors = []
    for u in universe:
        if u["source"] != "us" or not u["name"].startswith("Direxion") or not u["ticker"] or ok + failed >= LIMIT: continue
        url = f"https://www.direxion.com/holdings/{u['ticker']}.csv"
        try:
            time.sleep(1)
            text = get(url).decode("utf-8-sig", "replace")
            # The file gives weights either as a share of one or as a percentage; the largest value tells which.
            vals = [num(r.get("HoldingsPercent", "")) for r in csv.DictReader(io.StringIO(text[text.index('"TradeDate"'):]))]
            vals = [v for v in vals if v is not None]
            scale = 100.0 if vals and sum(vals) <= 3 else 1.0
            if csv_fund(u["etf_key"], text, "Direxion", url, "SecurityDescription", "HoldingsPercent", "StockTicker", "TradeDate", scale): ok += 1
            else: failed += 1
        except Exception as e:
            failed += 1
            if len(errors) < 4: errors.append(f"{u['ticker']}: {type(e).__name__}: {e}"[:100])
        if failed >= 8 and ok == 0: break
    report["direxion"] = {"ok": ok, "failed": failed, "errors": errors}

def dated_files(label, prefix, url_for, name_col, weight_col, ticker_col):
    """Issuers that publish one CSV per fund per day, with the date in the file's name. The latest file is
    looked for from today backwards, once, and that date is then used for every fund."""
    ok = failed = 0; errors = []; day = None; sample = ""
    funds = [u for u in universe if u["source"] == "us" and u["name"].startswith(prefix) and u["ticker"]]
    for u in funds:
        if ok + failed >= LIMIT: break
        try:
            text, last = None, None
            for back in ([0] if day else range(0, 8)):
                d = day or (dt.date.today() - dt.timedelta(days=back))
                url = url_for(u["ticker"], d)
                try:
                    time.sleep(1)
                    text = get(url).decode("utf-8-sig", "replace")
                    if weight_col in text[:3000]: day = d; break
                    text = None
                except Exception as e:
                    last = e
            if text is None: raise RuntimeError(f"no file: {type(last).__name__ + ': ' + str(last)[:60] if last else 'no weights column'}")
            sample = sample or text[:400]
            # The date is in the lines above the table when no column carries it.
            found = re.search(r"(\d{1,2}/\d{1,2}/\d{4}|\d{4}-\d{2}-\d{2})", text[:400])
            as_of = parse_date(found.group(1)) if found else day.isoformat()
            if csv_fund(u["etf_key"], text, label, url, name_col, weight_col, ticker_col, "", 1.0, as_of): ok += 1
            else: failed += 1
        except Exception as e:
            failed += 1
            if len(errors) < 4: errors.append(f"{u['ticker']}: {type(e).__name__}: {e}"[:120])
        if failed >= 6 and ok == 0: break
    report[label.lower().replace(" ", "_")] = {"funds": len(funds), "ok": ok, "failed": failed, "errors": errors, "sample": sample}

def globalx():
    dated_files("Global X", "Global X", lambda t, d: f"https://assets.globalxetfs.com/funds/holdings/{t.lower()}_full-holdings_{d:%Y%m%d}.csv", "Name", "% of Net Assets", "Ticker")

def kraneshares():
    dated_files("KraneShares", "KraneShares", lambda t, d: f"https://kraneshares.com/csv/{d:%m_%d_%Y}_{t.lower()}_holdings.csv", "Company Name", "% of Net Assets", "Ticker")

def betashares():
    """Betashares (Australia) publishes each fund's daily holdings at a fixed address by ASX code."""
    ok = failed = 0; errors = []
    funds = [u for u in universe if u["source"] == "australia" and u["ticker"] and u["name"].lower().startswith("betashares")]
    for u in funds[:LIMIT]:
        url = f"https://www.betashares.com.au/files/csv/{u['ticker']}_Portfolio_Holdings.csv"
        try:
            time.sleep(1)
            text = get(url).decode("utf-8-sig", "replace")
            found = re.search(r"^Date,(\d{4}-\d{2}-\d{2})", text[:600], re.M)
            if csv_fund(u["etf_key"], text, "Betashares", url, "Name", "Weight (%)", "Ticker", "", 1.0, found.group(1) if found else ""): ok += 1
            else: failed += 1
        except Exception as e:
            failed += 1
            if len(errors) < 4: errors.append(f"{u['ticker']}: {type(e).__name__}: {e}"[:120])
        if failed >= 8 and ok == 0: break
    report["betashares"] = {"funds": len(funds), "ok": ok, "failed": failed, "errors": errors}

def shanghai():
    """Shanghai Stock Exchange: each ETF's portfolio composition file for the trading day, published by the
    exchange. It lists the shares in one creation unit. Holdings listed elsewhere (Shenzhen, abroad) carry their
    cash value; Shanghai-listed shares carry only a quantity, valued at the exchange's own close of the day the
    file's NAV is struck (the previous trading day). Weight = value / NAV of the creation unit. store() refuses
    a fund whose weights then cover less than half of it."""
    import xml.etree.ElementTree as ET
    ok = failed = 0; errors = []
    quotes = json.loads(get("https://yunhq.sse.com.cn:32042/v1/sh1/list/exchange/equity?select=code,last,prev_close,date&begin=0&end=6000", referer="https://www.sse.com.cn/"))
    price = {}
    for code, last, prev, qday in quotes.get("list", []):
        price[code] = (str(qday), last, prev)
    funds = [u for u in universe if u["source"] == "china_sh" and u["ticker"]]
    for u in funds[:LIMIT]:
        url = f"https://query.sse.com.cn/etfDownload/downloadETF2Bulletin.do?etfType=087&fundCode={u['ticker']}"
        try:
            time.sleep(0.8)
            root = ET.fromstring(get(url, referer="https://www.sse.com.cn/"))
            nav_cu = num(root.findtext("NAVperCU") or "")
            day = root.findtext("TradingDay") or ""
            if not nav_cu: raise ValueError("no NAV per creation unit")
            rows = []
            for c in root.iter("Component"):
                amount = num(c.findtext("SubstitutionCashAmount") or "")
                name = (c.findtext("InstrumentName") or "").strip()
                code = (c.findtext("InstrumentID") or "").strip()
                if not amount and code in price:
                    qday, last, prev = price[code]
                    close = prev if qday == day else last  # the close the NAV was struck at
                    amount = (num(c.findtext("Quantity") or "") or 0) * (close or 0)
                if not name or not amount: continue
                rows.append({"name": name, "ticker": (c.findtext("InstrumentID") or "").strip(), "isin": "", "weight": 100 * amount / nav_cu, "sector": "", "country": "China", "asset_class": ""})
            as_of = f"{day[:4]}-{day[4:6]}-{day[6:8]}" if len(day) == 8 else ""
            if store(u["etf_key"], as_of, rows, "Shanghai Stock Exchange", url): ok += 1
            else: failed += 1
        except Exception as e:
            failed += 1
            if len(errors) < 4: errors.append(f"{u['ticker']}: {type(e).__name__}: {e}"[:120])
        if failed >= 15 and ok == 0: break
    report["shanghai"] = {"funds": len(funds), "ok": ok, "failed": failed, "errors": errors}

for fn in (ssga_us, spdr_eu, ark, direxion, globalx, kraneshares, betashares, shanghai):
    if ONLY and fn.__name__ not in ONLY: continue
    try: fn()
    except Exception as e: report[fn.__name__] = f"{type(e).__name__}: {e}"[:200]

report["probe"] = probe
if True:
    # Keep the last good file for any fund that failed today.
    hp, sp = H / "holdings.csv.gz", H / "summary.csv.gz"
    if sp.exists():
        old_s = {r["etf_key"]: r for r in csv.DictReader(gzip.open(sp, "rt", encoding="utf-8"))}
        missing = set(old_s) - set(summary)
        if missing:
            for r in csv.DictReader(gzip.open(hp, "rt", encoding="utf-8")):
                if r["etf_key"] in missing: holdings.setdefault(r["etf_key"], []).append(r)
            for k in missing:
                if k in holdings: summary[k] = old_s[k]
    if summary:
        with gzip.open(hp, "wt", newline="", encoding="utf-8", compresslevel=9) as fh:
            w = csv.DictWriter(fh, HOLD_HEADER, restval="", extrasaction="ignore"); w.writeheader()
            for k in sorted(holdings): w.writerows(holdings[k])
        with gzip.open(sp, "wt", newline="", encoding="utf-8") as fh:
            w = csv.DictWriter(fh, ["etf_key", "as_of", "n_holdings", "kept", "covered_pct", "source", "source_url", *PROV_FIELDS], restval="", extrasaction="ignore"); w.writeheader(); w.writerows(summary[k] for k in sorted(summary))
        report["new_snapshots"] = len(append_snapshots(summary, holdings))
report["etfs"] = len(summary); report["rows"] = sum(len(v) for v in holdings.values())
(H / "report.json").write_text(json.dumps(report, indent=1, ensure_ascii=False))
print(json.dumps(report, ensure_ascii=False)[:3000])
