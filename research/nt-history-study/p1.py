import warnings;warnings.filterwarnings('ignore')
import study as S, pandas as pd, math
d=pd.read_csv('nt_new.csv'); d=d[d.date=='2026-12-10'].copy()
d['market']=d.best_tip.map(S.T2M)
d['lkey']=d.country.map(S.norm)+'|'+d.league.map(S.norm); d['conf']=d.best_trust; d['odds']=d.best_odd
d['cb']=d.conf.map(S.cb); d['ob']=d.odds.map(S.ob)
d['p']=[S.nts(r) if isinstance(r.market,str) else None for r in d.itertuples()]
k=d[d.home=='KuPS']; print(k[['time','league','home','away','gh','ga','best_tip','conf','odds','best_res','ou_tip','ou_trust','ou_odd','ou_res','p']].to_string())
r=k.iloc[0]; 
class R: pass
o=R(); o.market='over15'; o.cb=S.cb(float(r.ou_trust)); o.ob=S.ob(float(r.ou_odd)); o.lkey=r.lkey; o.league=r.league
print('over15 index p',S.nts(o), 'league key hit', S.M['league'].get(f"{r.lkey}#dc-x2"), S.M['league'].get(f"{r.lkey}#over15"))
q=d[d.p>=0.68].sort_values(['p','conf'],ascending=False).reset_index(drop=True)
print('qualifying',len(q)); q['rank']=q.index+1
print(q[['rank','home','away','league','best_tip','conf','odds','p','gh','ga','best_res']].round(3).to_string())
