#!/usr/bin/env python3
"""One-off: sufficient statistics (won/n per market, band, league...) from the NerdyTips history up to 2026-12-03,
the data the frozen server/models/ntScoreModel.json was fitted on. Output: server/models/ntCounts.base.json.
usage: build_base_counts.py matches_graded.csv.gz out.json"""
import pandas as pd, json, re, unicodedata, sys
TIP2MKT={'1':'home','2':'away','1X':'dc-1x','X2':'dc-x2','12':'dc-12','GG':'btts','NG':'btts-no','H1+':'home-score','A1+':'away-score','H2+':'home-over15','A2+':'away-over15','over 1.5':'over15','over 2.5':'over25','over 3.5':'over35','under 3.5':'under35','under 1.5':'under15','under 2.5':'under25'}
def norm(s):
    s=unicodedata.normalize('NFKD',str(s)).encode('ascii','ignore').decode().lower(); return re.sub(r'[^a-z0-9]+','',s)
d=pd.read_csv(sys.argv[1]); d=d[(d.date<='2026-12-03')&(d.youth==0)&(d.women==0)].copy()
d['market']=d.best_tip.map(TIP2MKT); d=d[d.market.notna()].copy()
d['won']=d.best_won.astype(float); d['odds']=d.best_odd.astype(float); d['conf']=d.best_trust/10
d['lkey']=d.country.map(norm)+'|'+d.league.map(norm); d['lonly']=d.league.map(norm)
cb=lambda c:'10' if c>=9.995 else '9' if c>=9 else '8' if c>=8 else '7' if c>=7 else 'lt7'
ob=lambda o:'a<1.30' if o<1.30 else 'b1.30-1.50' if o<1.50 else 'c1.50-1.80' if o<1.80 else 'd1.80-2.20' if o<2.20 else 'e2.20+'
d['cb']=d.conf.map(cb); d['ob']=d.odds.map(ob); d['profit']=d.won.where(d.won==0,d.odds-1).where(d.won==1,-1.0)
d.loc[d.won==0,'profit']=-1.0; d.loc[d.won==1,'profit']=d.odds-1
def agg(keys,sep='|'):
    g=d.groupby(keys).agg(s=('won','sum'),n=('won','size'),p=('profit','sum'))
    out={}
    for k,r in g.iterrows():
        k=k if isinstance(k,tuple) else (k,)
        out[sep.join(k)]=[int(r.s),int(r.n),round(float(r.p),4)]
    return out
res={'through':'2026-12-03','rows':int(len(d)),
 'pm':agg(['market']),'band':agg(['market','cb','ob']),'bro':agg(['market','ob']),
 'league':{f'{k.split("|",2)[0]}|{k.split("|",2)[1]}#{k.split("|",2)[2]}':v for k,v in agg(['lkey','market'],'|').items()},
 'leagueOnly':{f'{k.split("|",1)[0]}#{k.split("|",1)[1]}':v for k,v in agg(['lonly','market'],'|').items()}}
json.dump(res,open(sys.argv[2],'w'),separators=(',',':'))
print(res['rows'],{k:len(v) for k,v in res.items() if isinstance(v,dict)})
