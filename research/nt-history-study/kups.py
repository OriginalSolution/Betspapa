import zipfile,re
z=zipfile.ZipFile('allMatches.xlsx')
ss=z.read('xl/sharedStrings.xml').decode()
strs=[re.sub(r'<[^>]+>','',m) for m in re.findall(r'<si>(.*?)</si>',ss,re.S)]
idx=[i for i,s in enumerate(strs) if 'KuPS' in s or 'CSKA Sofia' in s]
print([(i,strs[i]) for i in idx])
hdr=None
for sh in ['xl/worksheets/sheet2.xml','xl/worksheets/sheet3.xml']:
    x=z.read(sh).decode()
    rows=re.findall(r'<row[^>]*>(.*?)</row>',x,re.S)
    def vals(r):
        out=[]
        for c in re.finditer(r'<c r="([A-Z]+)\d+"([^>]*)>(?:<v>(.*?)</v>|<is>(.*?)</is>)?</c>',r):
            col,attrs,v,isv=c.groups()
            if 't="s"' in attrs and v is not None: v=strs[int(v)]
            elif isv: v=re.sub(r'<[^>]+>','',isv)
            out.append((col,v))
        return out
    print(sh,len(rows),vals(rows[0]))
    for r in rows:
        if any(f'<v>{i}</v>' in r for i in idx):
            v=vals(r)
            if any('KuPS' in str(a) for _,a in v) and any('CSKA' in str(a) for _,a in v): print(v)
