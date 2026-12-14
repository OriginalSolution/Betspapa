#!/usr/bin/env python3
"""NerdyTips public allMatches.xlsx -> JSON lines of EVERY match with a final score (stdlib only), for rebuilding league tables.
usage: nt_xlsx_matches.py allMatches.xlsx out.jsonl [min_date]
One line per match: d (date), c (country), l (league), h, a (teams), hg, ag (final score), tip, conf, odds, won (true/false/null when the best tip is not settled).
The score columns read 0:0 for a match that has not been played, so a row counts only when the best tip is Won or Lost, or the 1X2 tip is settled."""
import zipfile, re, json, sys, datetime
src, out = sys.argv[1], sys.argv[2]
min_date = sys.argv[3] if len(sys.argv) > 3 else '0000'
z = zipfile.ZipFile(src)
strs = [re.sub(r'<[^>]+>', '', m) for m in re.findall(r'<si>(.*?)</si>', z.read('xl/sharedStrings.xml').decode(), re.S)]
n = 0
with open(out, 'w') as fh:
    for sh in sorted(x for x in z.namelist() if x.startswith('xl/worksheets/sheet')):
        for r in re.findall(r'<row[^>]*>(.*?)</row>', z.read(sh).decode(), re.S):
            d = {}
            for c in re.finditer(r'<c r="([A-Z]+)\d+"([^>]*)>(?:<v>(.*?)</v>|<is>(.*?)</is>)?</c>', r):
                col, attrs, v, isv = c.groups()
                if 't="s"' in attrs and v is not None: v = strs[int(v)]
                elif isv: v = re.sub(r'<[^>]+>', '', isv)
                d[col] = v
            try: dt = (datetime.date(1899, 12, 30) + datetime.timedelta(days=int(float(d['A'])))).isoformat()
            except Exception: continue
            if dt < min_date: continue
            settled = d.get('P') in ('Won', 'Lost') or d.get('X') in ('Won', 'Lost') or d.get('T') in ('Won', 'Lost')
            if not settled: continue
            try: hg, ag = int(float(d['G'])), int(float(d['H']))
            except Exception: continue
            try: conf, odds = float(d['M']), float(d['N'])
            except Exception: conf, odds = None, None
            won = True if d.get('P') == 'Won' else False if d.get('P') == 'Lost' else None
            fh.write(json.dumps({'d': dt, 'c': d.get('C'), 'l': d.get('D'), 'h': d.get('E'), 'a': d.get('F'), 'hg': hg, 'ag': ag,
                                 'tip': d.get('L'), 'conf': conf, 'odds': odds, 'won': won}) + '\n'); n += 1
print(n)
