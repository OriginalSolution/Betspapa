import zipfile,re,csv,datetime
z=zipfile.ZipFile('allMatches.xlsx')
ss=z.read('xl/sharedStrings.xml').decode()
strs=[re.sub(r'<[^>]+>','',m) for m in re.findall(r'<si>(.*?)</si>',ss,re.S)]
cols='A B C D E F G H I J K L M N O P Q R S T U V W X Y Z AA AB AC AD'.split()
w=csv.writer(open('nt_new.csv','w'));w.writerow(['date','time','country','league','home','away','gh','ga','best_tip','best_trust','best_odd','best_res','ou_tip','ou_trust','ou_odd','ou_res'])
n=0
for sh in ['xl/worksheets/sheet2.xml','xl/worksheets/sheet3.xml']:
    x=z.read(sh).decode()
    for r in re.findall(r'<row[^>]*>(.*?)</row>',x,re.S):
        d={}
        for c in re.finditer(r'<c r="([A-Z]+)\d+"([^>]*)>(?:<v>(.*?)</v>|<is>(.*?)</is>)?</c>',r):
            col,attrs,v,isv=c.groups()
            if 't="s"' in attrs and v is not None: v=strs[int(v)]
            elif isv: v=re.sub(r'<[^>]+>','',isv)
            d[col]=v
        try: dt=(datetime.date(1899,12,30)+datetime.timedelta(days=int(float(d['A'])))).isoformat()
        except: continue
        w.writerow([dt,d.get('B'),d.get('C'),d.get('D'),d.get('E'),d.get('F'),d.get('G'),d.get('H'),d.get('L'),d.get('M'),d.get('N'),d.get('P'),d.get('Q'),d.get('R'),d.get('S'),d.get('T')]);n+=1
print(n)
