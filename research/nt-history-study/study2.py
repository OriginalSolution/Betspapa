import warnings;warnings.filterwarnings('ignore')
import study as S, pandas as pd, json
d=S.d
def build2(cv,ce):
    t,_,_=S.build(d,cv,ce,min_n=20)
    w=t[(t.n>=20)&(t.shrunk>=0.78)&(t.wlo>=0.70)&(t.vn>=5)&(t.vhit>=0.70)]
    b=t[(t.n>=20)&((t.shrunk<=0.55)|(t.whi<0.62))&((t.vn<5)|(t.vhit<0.62))]
    return t,w,b
t,w,b=build2('2026-09-01','2026-11-21')
out={'n_white':len(w)}
for s,e in [('2026-11-21','2026-12-10'),('2026-12-04','2026-12-10')]:
    out[f'{s}..{e}']=S.backtest(d,s,e,'white',w)
print(json.dumps(out,default=int))
t2,w2,b2=build2('2026-10-01','2026-12-12')
w2.sort_values('shrunk',ascending=False).to_csv('whitelist_loose.csv',index=False); b2.sort_values('shrunk').to_csv('blacklist_loose.csv',index=False)
print('prod loose white',len(w2),'black',len(b2))
c=['level','lkey','market','ob','n','hit','shrunk','vn','vhit']
print(w2.sort_values('shrunk',ascending=False)[c].head(30).round(3).to_string())
print(b2.sort_values('shrunk')[c].head(20).round(3).to_string())
# market x odds band overall (all data) and amateur-type o25 check
g=d.groupby(['market','ob']).won.agg(['mean','count']).round(3); print(g[g['count']>=300].sort_values('mean',ascending=False).head(15).to_string())
