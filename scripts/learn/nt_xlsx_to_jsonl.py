#!/usr/bin/env python3
"""NerdyTips public allMatches.xlsx -> JSON lines of settled best tips (stdlib only).
usage: nt_xlsx_to_jsonl.py allMatches.xlsx out.jsonl [min_date]"""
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
            if dt < min_date or d.get('P') not in ('Won', 'Lost'): continue
            try: conf, odds = float(d['M']), float(d['N'])
            except Exception: continue
            fh.write(json.dumps({'date': dt, 'country': d.get('C'), 'league': d.get('D'), 'home': d.get('E'), 'away': d.get('F'),
                                 'tip': d.get('L'), 'confidence': conf, 'odds': odds, 'won': d['P'] == 'Won'}) + '\n'); n += 1
print(n)
