import pandas as pd, numpy as np, json, re, unicodedata, math, sys
d=pd.read_csv('nt_new.csv')
T2M={'1':'home','2':'away','1X':'dc-1x','X2':'dc-x2','GG':'btts','NG':'btts-no','HS':'home-score','AS':'away-score','HS2+':'home-over15','AS2+':'away-over15',
 'Over 1.5':'over15','Over 2.5':'over25','Over 3.5':'over35','Under 1.5':'under15','Under 2.5':'under25','Under 3.5':'under35'}
d['market']=d.best_tip.map(T2M); d=d[d.market.notna()&d.best_res.isin(['Won','Lost'])].copy()
# B teams are matched on the team name only (name ends in " B", e.g. "Barcelona B"); a "B" in a league name is a league or
# group ("Serie B", "Primera B", "Girone B"), and the old \bB\b dropped those leagues.
youth=re.compile(r'(\bU\d{2}\b|women|\bW\b|reserve|\bII\b|youth|akatemia|primavera)',re.I)
bteam=re.compile(r'\sB\s*$',re.I)
d=d[~(d.league.astype(str).str.contains(youth)|d.home.astype(str).str.contains(youth)|d.away.astype(str).str.contains(youth)
      |d.home.astype(str).str.contains(bteam)|d.away.astype(str).str.contains(bteam))]
def norm(s): s=unicodedata.normalize('NFKD',str(s)).encode('ascii','ignore').decode().lower(); return re.sub(r'[^a-z0-9]+','',s)
d['won']=(d.best_res=='Won').astype(int); d['odds']=d.best_odd.astype(float); d['conf']=d.best_trust.astype(float)
d['lkey']=d.country.map(norm)+'|'+d.league.map(norm)
cb=lambda c:'10' if c>=9.995 else '9' if c>=9 else '8' if c>=8 else '7' if c>=7 else 'lt7'
ob=lambda o:'a<1.30' if o<1.30 else 'b1.30-1.50' if o<1.50 else 'c1.50-1.80' if o<1.80 else 'd1.80-2.20' if o<2.20 else 'e2.20+'
d['cb']=d.conf.map(cb); d['ob']=d.odds.map(ob)
d.to_csv('nt_clean.csv',index=False)
K=25
def wilson(h,n,z=1.645):
    if n==0: return 0,1
    p=h/n; den=1+z*z/n; c=p+z*z/(2*n); r=z*math.sqrt(p*(1-p)/n+z*z/(4*n*n)); return (c-r)/den,(c+r)/den
def build(df, cut_val, cut_end, min_n=30):
    """df: all rows; train < cut_val; validation [cut_val, cut_end)."""
    tr=df[df.date<cut_val]; va=df[(df.date>=cut_val)&(df.date<cut_end)]
    pm=tr.groupby('market').won.mean().to_dict()
    pmb=tr.groupby(['market','ob']).won.mean().to_dict()
    rows=[]
    for keys,lvl in ((['lkey','market'],'league+market'),(['lkey','market','ob'],'league+market+price')):
        g=tr.groupby(keys).won.agg(['sum','count']).reset_index()
        gv=va.groupby(keys).won.agg(['sum','count']).reset_index().rename(columns={'sum':'vs','count':'vn'})
        g=g.merge(gv,on=keys,how='left').fillna({'vs':0,'vn':0})
        for r in g.itertuples(index=False):
            r=r._asdict(); prior=pmb.get((r['market'],r.get('ob')),pm[r['market']]) if lvl.endswith('price') else pm[r['market']]
            n=r['count']; s=r['sum']; shr=(s+K*prior)/(n+K); lo,hi=wilson(s,n)
            rows.append(dict(level=lvl,lkey=r['lkey'],market=r['market'],ob=r.get('ob',''),n=int(n),hit=s/n,shrunk=shr,wlo=lo,whi=hi,prior=prior,vn=int(r['vn']),vhit=(r['vs']/r['vn'] if r['vn'] else None)))
    t=pd.DataFrame(rows)
    white=t[(t.n>=min_n)&(t.shrunk>=0.80)&(t.wlo>=0.74)&(t.vn>=8)&(t.vhit>=0.75)]
    black=t[(t.n>=min_n)&((t.shrunk<=0.55)|(t.whi<0.62))&((t.vn<8)|(t.vhit<0.62))]
    return t,white,black
def wl_lookup(white):
    a={(r.lkey,r.market):r.shrunk for r in white[white.level=='league+market'].itertuples()}
    b={(r.lkey,r.market,r.ob):r.shrunk for r in white[white.level=='league+market+price'].itertuples()}
    return a,b
def wl_score(row,a,b):
    return b.get((row.lkey,row.market,row.ob)) or a.get((row.lkey,row.market))
# ntScore (frozen) in python
M=json.load(open('/workspace/Betspapa/server/models/ntScoreModel.json'))
lg=lambda p: math.log(min(1-1e-4,max(1e-4,p))/(1-min(1-1e-4,max(1e-4,p))))
def nts(r):
    pm=M['pm'].get(r.market)
    if pm is None: return None
    pb=M['band'].get(f"{r.market}|{r.cb}|{r.ob}",pm)
    hit=M['league'].get(f"{r.lkey}#{r.market}") or M['leagueOnly'].get(f"{norm(r.league)}#{r.market}")
    pl=hit[0] if hit else pm
    return 1/(1+math.exp(-(lg(pb)+lg(pl)-lg(pm))))
RUNGS=[10,15,20,25,30,35,40,45,50]
def ladder(day_rows, key):
    g=day_rows.dropna(subset=[key]).sort_values([key,'conf'],ascending=False)
    out={}
    for n in [3]+RUNGS:
        if len(g)>=max(n,5 if n>3 else 3):
            top=g.head(n); out[n]=int(n-top.won.sum())
    return out,g
def backtest(df,start,end,method,white=None):
    rs=df[(df.date>=start)&(df.date<=end)].copy()
    if method=='index':
        rs['k']=[nts(r) for r in rs.itertuples()]; rs.loc[rs.k<0.68,'k']=np.nan
    else:
        a,b=wl_lookup(white); rs['k']=[wl_score(r,a,b) for r in rs.itertuples()]
    legs=0;hits=0;res={n:dict(codes=0,won=0,miss1=0,miss2=0) for n in [3]+RUNGS};days=0
    for day,g in rs.groupby('date'):
        days+=1
        out,gg=ladder(g,'k')
        top50=gg.head(50); legs+=len(top50); hits+=int(top50.won.sum())
        for n,miss in out.items():
            x=res[n]; x['codes']+=1; x['won']+=miss==0; x['miss1']+=miss==1; x['miss2']+=miss==2
    return dict(days=days,legs=legs,leg_hit=round(hits/legs,3) if legs else None,rungs={n:v for n,v in res.items() if v['codes']})
if __name__=='__main__':
    # Backtest split: train < 2026-09-01, validate 2026-09-01..2026-11-20, test 2026-11-21..2026-12-10
    t,w,b=build(d,'2026-09-01','2026-11-21')
    print('backtest whitelist',len(w),'blacklist',len(b))
    out={}
    for (s,e) in [('2026-11-21','2026-12-10'),('2026-12-04','2026-12-10')]:
        out[f'{s}..{e}']=dict(index=backtest(d,s,e,'index'),whitelist=backtest(d,s,e,'white',w))
    json.dump(out,open('backtest.json','w'),indent=1,default=int)
    print(json.dumps(out,indent=1,default=int))
    # production: train < 2026-10-01, validate 2026-10-01..2026-12-11 (recent form), then refit counts on all
    t2,w2,b2=build(d,'2026-10-01','2026-12-12')
    w2.to_csv('whitelist.csv',index=False); b2.to_csv('blacklist.csv',index=False); t2.to_csv('combos_all.csv',index=False)
    print('production whitelist',len(w2),'blacklist',len(b2))
