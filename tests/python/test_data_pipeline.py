"""Data pipeline tests without network access: provenance, snapshots, bond classification, N-PORT parsing,
and the refresh report's judgements. Run: python3 -m unittest discover -s tests/python"""
import gzip, importlib, io, os, sys, tempfile, unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/universe"))
sys.path.insert(0, str(ROOT / "scripts/ops"))


def merge_rules():
    src = (ROOT / "scripts/universe/merge.py").read_text()
    ns = {}
    exec(src[: src.index("issuers = {")], ns)  # the classification rules only, not the file merge
    return ns["asset_class"]


class Provenance(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); self.cwd = os.getcwd(); os.chdir(self.tmp.name)
        os.makedirs("data/holdings")
        import provenance; self.p = importlib.reload(provenance)

    def tearDown(self):
        os.chdir(self.cwd); self.tmp.cleanup()

    def test_status(self):
        today = self.p.RUN_AT.date().isoformat()
        self.assertEqual(self.p.status_for(today, "daily"), "official_daily")
        self.assertEqual(self.p.status_for("2020-01-31", "daily"), "official_delayed")
        self.assertEqual(self.p.status_for(today, "quarterly"), "official_delayed")
        self.assertEqual(self.p.status_for("", "daily"), "official_delayed")

    def test_content_hash_ignores_row_order(self):
        a = [["X", "AAPL", 5.0], ["X", "MSFT", 4.0]]
        self.assertEqual(self.p.content_sha(a), self.p.content_sha(list(reversed(a))))
        self.assertNotEqual(self.p.content_sha(a), self.p.content_sha([["X", "AAPL", 5.1], ["X", "MSFT", 4.0]]))

    def test_snapshots_are_append_only_and_idempotent(self):
        summary = {"F1": {"as_of": "2026-11-27", "source": "Test", "data_status": "official_daily"}}
        holdings = {"F1": [{"holding_key": "A", "weight": 50}, {"holding_key": "B", "weight": 50}]}
        self.assertEqual(self.p.append_snapshots(summary, holdings), ["F1"])
        self.assertEqual(self.p.append_snapshots(summary, holdings), [])  # same run twice: nothing new
        holdings2 = {"F1": [{"holding_key": "A", "weight": 60}, {"holding_key": "B", "weight": 40}]}
        summary2 = {"F1": {**summary["F1"], "as_of": "2026-11-30"}}
        self.assertEqual(self.p.append_snapshots(summary2, holdings2), ["F1"])
        rows = gzip.open(self.p.INDEX, "rt").read().strip().splitlines()
        self.assertEqual(len(rows), 3)  # header + two snapshots: the first is kept, not replaced

    def test_raw_store_hashes_files(self):
        store = self.p.RawStore()
        digest = store.keep("https://example.test/f.csv", b"a,b\n1,2\n")
        self.assertEqual(len(digest), 64)
        self.assertEqual(store.by_url["https://example.test/f.csv"], digest)


class BondClassification(unittest.TestCase):
    def test_bond_names(self):
        ac = merge_rules()
        for name in ["iShares iBonds Oct 2030 Term TIPS ETF", "JPMorgan Mortgage-Backed Securities ETF", "Invesco Senior Loan ETF",
                     "iShares Euro AAA CLO Active UCITS ETF", "Amundi Euro Corporates UCITS ETF", "Xtrackers II EUR Overnight Rate Swap",
                     "iShsII-US Aggregate Bd U.ETF Reg.Shares EUR (Acc) Hdgd oN", "Lyxor BTP Monthly -1x Inverse", "Vanguard Total Treasury ETF"]:
            self.assertIn(ac(name), ("fixed_income", "money_market"), name)

    def test_not_bonds(self):
        ac = merge_rules()
        for name in ["Vanguard Australian Shares High Yield ETF", "Return Stacked Global Stocks & Bonds ETF", "Invesco High Yield Equity Dividend Achievers ETF",
                     "7RCC Spot Bitcoin and Carbon Credit Futures ETF", "iShares Core MSCI World UCITS ETF"]:
            self.assertNotEqual(ac(name), "fixed_income", name)


class NportParsing(unittest.TestCase):
    XML = b'''<?xml version="1.0"?><edgarSubmission xmlns="http://www.sec.gov/edgar/nport"><headerData><filerInfo><seriesClassInfo><seriesId>S000004310</seriesId></seriesClassInfo></filerInfo></headerData>
<formData><genInfo><seriesId>S000004310</seriesId><repPdDate>2026-09-30</repPdDate></genInfo><fundInfo><netAssets>1000.5</netAssets></fundInfo><invstOrSecs>
<invstOrSec><name>US Treasury N/B</name><title>T 4 1/4 11/15/34</title><pctVal>2.5</pctVal><assetCat>DBT</assetCat><issuerCat>UST</issuerCat><invCountry>US</invCountry></invstOrSec>
<invstOrSec><name>N/A</name><title>FNMA pool</title><pctVal>1.0</pctVal><assetCat>ABS-MBS</assetCat><issuerConditional issuerCat="OTHER" desc="x"/><invCountry>US</invCountry></invstOrSec>
</invstOrSecs></formData></edgarSubmission>'''

    def test_parse_and_bond_types(self):
        src = (ROOT / "scripts/universe/nport_live.py").read_text()
        ns = {}
        exec("import io, re\nimport xml.etree.ElementTree as ET\n" + src[src.index("def local(tag)"): src.index("# 3-4.")], ns)
        rep = ns["parse"](self.XML)
        self.assertEqual((rep["series"], rep["date"], rep["net_assets"]), ("S000004310", "2026-09-30", 1000.5))
        from nport_common import fund_rows
        rows, n, covered = fund_rows("K", rep["positions"])
        self.assertEqual({r[2]: r[5] for r in rows}, {"US Treasury N/B": "Government bonds", "FNMA pool": "Securitised"})


class ReportJudgement(unittest.TestCase):
    def test_judge(self):
        import refresh_report as r
        self.assertEqual(r.judge({"ok": True, "rows": 10})[0], "ok")
        self.assertEqual(r.judge({"ok": False, "error": "HTTPError 403"})[0], "failed")
        self.assertEqual(r.judge({"ok": 100, "failed": 2})[0], "ok")         # a couple of closed funds is normal
        self.assertEqual(r.judge({"ok": 50, "failed": 40})[0], "partial")
        self.assertEqual(r.judge({"ok": 0, "failed": 15})[0], "failed")

    def test_hint_uses_the_last_error(self):
        import refresh_report as r
        self.assertIn("column", r.hint(["india: HTTP Error 403: Forbidden", "KeyError: 'ticker'"]))


if __name__ == "__main__":
    unittest.main()


class Identifiers(unittest.TestCase):
    def test_isin_check_digit(self):
        from nport_common import clean_id, isin_ok
        self.assertTrue(isin_ok("US0378331005"))
        self.assertFalse(isin_ok("US0378331006"))
        self.assertEqual(clean_id("nl0010273215", "isin"), "NL0010273215")
        self.assertEqual(clean_id("US0378331006", "isin"), "")  # wrong check digit is dropped, not guessed
        self.assertEqual(clean_id("000000000", "cusip"), "")    # N-PORT's placeholder for "none"
        self.assertEqual(clean_id("B0YBKJ7", "sedol"), "B0YBKJ7")


class CountryFromOwnFiling(unittest.TestCase):
    """enrich.py: countries come from the same fund's own N-PORT report, never from look-alike names elsewhere."""
    HEAD = ["etf_key", "holding_key", "name", "ticker", "weight", "sector", "country", "asset_class", "isin", "cusip", "sedol", "country_source", "sector_source"]

    def write(self, path, header, rows):
        import csv
        buf = io.StringIO(); w = csv.writer(buf); w.writerow(header); w.writerows(rows)
        Path(path).write_bytes(gzip.compress(buf.getvalue().encode()))

    def read(self, path):
        import csv
        return list(csv.DictReader(io.StringIO(gzip.decompress(Path(path).read_bytes()).decode())))

    def run_enrich(self, issuer_rows, sec_rows, positions):
        import subprocess
        with tempfile.TemporaryDirectory() as d:
            os.makedirs(f"{d}/data/holdings")
            self.write(f"{d}/data/holdings/holdings.csv.gz", self.HEAD, issuer_rows)
            self.write(f"{d}/data/holdings/sec_holdings.csv.gz", self.HEAD, sec_rows)
            self.write(f"{d}/data/holdings/sec_positions.csv.gz",
                       ["etf_key", "as_of", "accession", "holding_key", "name", "isin", "cusip", "sedol", "country", "weight"], positions)
            subprocess.run([sys.executable, str(ROOT / "scripts/universe/enrich.py")], cwd=d, check=True, capture_output=True)
            return self.read(f"{d}/data/holdings/holdings.csv.gz"), self.read(f"{d}/data/holdings/sec_holdings.csv.gz")

    def test_fills_from_the_same_fund_and_keeps_apa_apart(self):
        issuer = [["SPDW", "APA", "APA GROUP", "APA", "0.05", "", "", "", "", "", "", "", ""],
                  ["SPDW", "ASML", "ASML HOLDING NV", "ASML", "1.5", "", "", "", "NL0010273215", "", "", "", ""],
                  ["SPDW", "UNKNOWNCO", "UNKNOWN CO", "", "0.2", "", "", "", "", "", "", "", ""],
                  ["SPY", "APA", "APA CORP", "APA", "0.02", "", "", "", "", "", "", "", ""]]
        sec = [["XYZ", "APA", "APA CORP", "", "0.3", "", "United States", "Equity", "", "", "", "SEC N-PORT", ""]]
        positions = [["SPDW", "2026-09-30", "acc1", "APA", "APA Group", "", "", "", "Australia", "0.05"],
                     ["SPDW", "2026-09-30", "acc1", "ASMLHOLDING", "ASML Holding N.V.", "NL0010273215", "", "", "Netherlands", "1.5"],
                     ["SPY", "2026-09-30", "acc2", "APA", "APA Corp", "", "", "", "United States", "0.02"]]
        hold, _ = self.run_enrich(issuer, sec, positions)
        by = {(r["etf_key"], r["name"]): r for r in hold}
        self.assertEqual(by[("SPDW", "APA GROUP")]["country"], "Australia")
        self.assertEqual(by[("SPDW", "ASML HOLDING NV")]["country"], "Netherlands")  # matched by ISIN despite another name
        self.assertTrue(by[("SPDW", "ASML HOLDING NV")]["country_source"].startswith("SEC N-PORT"))
        self.assertEqual(by[("SPDW", "UNKNOWN CO")]["country"], "")                 # no match: left empty, never guessed
        self.assertEqual(by[("SPY", "APA CORP")]["country"], "United States")
        self.assertNotEqual(by[("SPDW", "APA GROUP")]["holding_key"], by[("SPY", "APA CORP")]["holding_key"])  # two companies, two keys

    def test_one_company_in_two_countries_stays_one_security(self):
        issuer = [["A", "LINDE", "Linde plc", "", "1", "", "Ireland", "", "", "", "", "", ""]]
        sec = [["B", "LINDE", "LINDE PLC", "", "1", "", "United States", "Equity", "", "", "", "SEC N-PORT", ""],
               ["C", "LINDE", "LINDE PLC", "", "1", "", "United States", "Equity", "", "", "", "SEC N-PORT", ""]]
        hold, s = self.run_enrich(issuer, sec, [])
        self.assertEqual(hold[0]["holding_key"], "LINDE")
        self.assertEqual({r["holding_key"] for r in s}, {"LINDE"})
