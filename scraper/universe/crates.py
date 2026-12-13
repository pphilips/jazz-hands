import os
OUT=os.environ.get('OUT','../../data/universe')
import json,pickle,collections,math,re
core=json.load(open(os.environ.get('CORE','deep/core.json')))
names=json.load(open('/tmp/jx/players.json'));recs=json.load(open('/tmp/jx/records.json'));ver=json.load(open('/tmp/jx/versions.json'))
keep=pickle.load(open('keep.pkl','rb'))
clean=lambda s:re.sub(r" \(\d+\)$","",s)
idx={n[0]:i for i,n in enumerate(core['nodes'])}
keys=[n[2] for n in core['nodes']]
anc=[[k[:j] for j in [len(k)]+[m.start() for m in re.finditer(r'\.',k)]] for k in keys]  # all prefixes
size={c['k']:c['size'] for c in core['clusters']}
pop=lambda r:ver.get(str(r[2]),1) if r[2] else 1
# per cluster: master -> (score, rid, members)
best=collections.defaultdict(dict)
COMP=re.compile(r"(?i)\b(masters?|giants|story|important|recordings|golden|best|collection|classic albums|portrait|anthology|essential|complete|spectrum|world of|songs of|greatest|hits|years|sessions 19|19\d\d ?[-–] ?19\d\d|the permanent|legends?|history|treasury|archives?|radio|broadcasts?|live at the|in concert|v\.?a\.?|various|compil|retrospective|definitive|ultimate|platinum|gold|centennial|tribute|box|the very|jazz club|jazz in|great jazz)\b")
cyr={c['k']:(c['yr'] or [0,0]) for c in core['clusters']}
for rid,mm in keep.items():
    r=recs[str(rid)];ins=[idx[p] for p in set(mm) if p in idx]
    if len(ins)<2:continue
    lineup=max(len(set(mm)),1)
    if lineup>28 or COMP.search(r[0]):continue
    ry=int(r[1]) if (r[1] or '').isdigit() else 0
    cnt=collections.defaultdict(list)
    for i in ins:
        for a in anc[i]:cnt[a].append(i)
    p=pop(r);mk=r[2] or -rid
    for a,ms in cnt.items():
        if len(ms)<2:continue
        y1=cyr.get(a,[0,0])[1]
        if ry and y1 and ry>y1+15:continue
        sc=len(ms)*(len(ms)/lineup)**0.5*math.log(2+p)
        old=best[a].get(mk)
        if not old or sc>old[0] or (sc==old[0] and int(r[1] or 9999)<int(recs[str(old[1])][1] or 9999)):best[a][mk]=(sc,rid,ms)
out={}
for a,d in best.items():
    rows=[];seen=set()
    for sc,rid,ms in sorted(d.values(),key=lambda t:-t[0]):
        if len(rows)>=12:break
        r=recs[str(rid)];nt=(re.sub(r'(?i)[\s,:-]*(vol(ume)?\.?|part|pt\.?)\s*[\divx]+.*$','',r[0]).strip().lower(),tuple(r[3][:1]))
        if nt in seen:continue
        seen.add(nt)
        r=recs[str(rid)];yr=int(r[1]) if (r[1] or '').isdigit() else 0
        ld=clean(names.get(str(r[3][0]),'')) if r[3] else ''
        ms=sorted(ms,key=lambda i:-core['nodes'][i][3])
        rows.append([r[0][:80],yr,ld,pop(r),ms[:14],len(ms),rid,r[2] or 0])
    out[a]=rows
json.dump(out,open(OUT+'/crates.json','w'),separators=(',',':'),ensure_ascii=False)
for k in ['2','2.0','2.0.1','0.2','0.2.0']:
    c=next((c for c in core['clusters'] if c['k']==k),None);print('\n',k,c and c['n'])
    for r in out.get(k,[])[:8]:print('  ',r[1],r[0],'/',r[2],'pop',r[3],'members',r[5])
