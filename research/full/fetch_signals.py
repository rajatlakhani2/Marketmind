# Downloads two new data sets for the full-market test (runs on GitHub Actions; NSE blocks most cloud IPs but
# not GitHub's runners):
#   1. Delivery %: NSE's daily security-wise delivery file MTO_ddmmyyyy.DAT, every trading day for ~10 years.
#      -> deliv.json.gz  { "YYYY-MM-DD": { SYMBOL: [traded qty, deliverable qty], ... }, ... }  (EQ series only)
#   2. Insider trading (SEBI PIT) disclosures from NSE, month by month.
#      -> pit.json.gz  [ { sym, cat (Promoters / Promoter Group / Director / KMP / ...), type (Buy/Sell), mode,
#                          qty, val (rupees), tradeFrom, tradeTo, disclosed (date it became public) } ]
# Usage: python3 fetch_signals.py [years]
import datetime as dt, gzip, http.cookiejar, json, sys, time, urllib.request
from concurrent.futures import ThreadPoolExecutor

YEARS = float(sys.argv[1]) if len(sys.argv) > 1 else 10.2
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"
today = dt.date.today(); start = today - dt.timedelta(days=int(YEARS * 365.25))

# ---------- 1. delivery files ----------
def mto(day):
    url = f"https://nsearchives.nseindia.com/archives/equities/mto/MTO_{day:%d%m%Y}.DAT"
    for a in range(3):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Referer": "https://www.nseindia.com/"})
            with urllib.request.urlopen(req, timeout=30) as r:
                txt = r.read().decode("latin-1")
            out = {}
            for line in txt.splitlines():
                p = [x.strip() for x in line.split(",")]
                # record type 20 = one security: 20,sr,SYMBOL,SERIES,traded qty,deliverable qty,% delivery
                if len(p) >= 7 and p[0] == "20" and p[3] in ("EQ", "BE", "BZ", "SM", "ST"):
                    try: out[p[2]] = [int(float(p[4])), int(float(p[5]))]
                    except ValueError: pass
            return day, out
        except urllib.error.HTTPError as e:
            if e.code == 404: return day, None          # holiday / weekend
            time.sleep(2 + 3 * a)
        except Exception:
            time.sleep(2 + 3 * a)
    return day, "fail"

days = [start + dt.timedelta(days=i) for i in range((today - start).days + 1)]
days = [d for d in days if d.weekday() < 5]
deliv, fails = {}, []
with ThreadPoolExecutor(6) as ex:
    for day, res in ex.map(mto, days):
        if res == "fail": fails.append(str(day))
        elif res: deliv[str(day)] = res
print(f"delivery: {len(deliv)} trading days, {sum(len(v) for v in deliv.values())} rows, {len(fails)} failed days {fails[:10]}")
if deliv:
    k = sorted(deliv)[-1]; print("sample", k, list(deliv[k].items())[:3])
with gzip.open("deliv.json.gz", "wt") as f: json.dump(deliv, f, separators=(",", ":"))

# ---------- 2. insider trading disclosures ----------
NSE = "https://www.nseindia.com"
cj = http.cookiejar.CookieJar(); op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))
def get(path, ref="/", accept="application/json, text/plain, */*"):
    req = urllib.request.Request(NSE + path, headers={"User-Agent": UA, "Accept": accept, "Accept-Language": "en-US,en;q=0.9", "Referer": NSE + ref})
    with op.open(req, timeout=60) as r: return r.read().decode("utf-8", "replace")
def warm():
    for p in ("/", "/companies-listing/corporate-filings-insider-trading"):
        try: get(p, accept="text/html")
        except Exception as e: print("warm", p, e)
warm()
def num(x):
    try: return float(str(x).replace(",", ""))
    except Exception: return None
def dmy(s):
    s = (s or "").strip()[:11]
    for fmt in ("%d-%b-%Y", "%d-%m-%Y", "%Y-%m-%d"):
        try: return str(dt.datetime.strptime(s, fmt).date())
        except Exception: pass
    return None
pit, seen, sample = [], set(), None
m = dt.date(start.year, start.month, 1)
while m <= today:
    nxt = dt.date(m.year + (m.month == 12), m.month % 12 + 1, 1)
    end = min(nxt - dt.timedelta(days=1), today)
    rows = None
    for a in range(4):
        try:
            j = json.loads(get(f"/api/corporates-pit?index=equities&from_date={m:%d-%m-%Y}&to_date={end:%d-%m-%Y}", ref="/companies-listing/corporate-filings-insider-trading"))
            rows = j.get("data", j) if isinstance(j, dict) else j
            break
        except Exception as e:
            print(m, "retry", a, str(e)[:120]); time.sleep(4 + 4 * a); warm()
    if rows is None: print(m, "FAILED"); m = nxt; continue
    if rows and sample is None: sample = rows[0]; print("PIT keys:", list(sample.keys())); print(json.dumps(sample)[:900])
    for r in rows:
        rec = {"sym": r.get("symbol"), "cat": r.get("personCategory"), "type": r.get("tdpTransactionType") or r.get("acqtype"),
               "mode": r.get("acqMode"), "sec": r.get("secType"), "qty": num(r.get("secAcq")), "val": num(r.get("secVal")),
               "tradeFrom": dmy(r.get("acqfromDt")), "tradeTo": dmy(r.get("acqtoDt")),
               "disclosed": dmy(r.get("date") or r.get("intimDt")), "pct_after": num(r.get("afterAcqSharesPer"))}
        key = json.dumps(rec, sort_keys=True)
        if key not in seen: seen.add(key); pit.append(rec)
    print(f"{m:%Y-%m}: {len(rows)} rows (total {len(pit)})")
    time.sleep(1.2)
    m = nxt
with gzip.open("pit.json.gz", "wt") as f: json.dump(pit, f, separators=(",", ":"))
from collections import Counter
print("PIT total", len(pit), Counter(r["cat"] for r in pit).most_common(8), Counter(r["type"] for r in pit).most_common(5), Counter(r["mode"] for r in pit).most_common(6))
if len(deliv) < 1500 or len(pit) < 1000: sys.exit("not enough data downloaded")
