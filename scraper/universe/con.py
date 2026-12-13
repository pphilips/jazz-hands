import os
OUT=os.environ.get('OUT','../../data/universe')
import json,pickle,collections,math,re,os
core=json.load(open(os.environ.get('CORE','deep/core.json')))
names=json.load(open('/tmp/jx/players.json'));recs=json.load(open('/tmp/jx/records.json'));ver=json.load(open('/tmp/jx/versions.json'))
keep=pickle.load(open('keep.pkl','rb'))
exec(open('crates.py').read().split('best=collections')[1].split('cyr=')[0].split('\n',1)[1])  # COMP regex
clean=lambda s:re.sub(r" \(\d+\)$","",s)
nodes=core['nodes'];idx={n[0]:i for i,n in enumerate(nodes)}
scene=lambda k:'.'.join(k.split('.')[:2])
mixk=[set(m[0] for m in n[8]) for n in nodes]
pop=lambda r:ver.get(str(r[2]),1) if r[2] else 1
cand=collections.defaultdict(dict)  # (p,s) -> master -> (cnt,rid)
for rid,mm in keep.items():
    r=recs[str(rid)];ins=list({idx[p] for p in mm if p in idx})
    if len(ins)<2 or len(set(mm))>28 or COMP.search(r[0]):continue
    sc=collections.Counter(scene(nodes[i][2]) for i in ins)
    mk=r[2] or -rid
    for i in ins:
        own=scene(nodes[i][2])
        for s in mixk[i]:
            c=sc.get(s,0)-(1 if s==own else 0)
            if c<1:continue
            o=cand[(i,s)].get(mk)
            if not o or c>o[0]:cand[(i,s)][mk]=(c,rid)
out=collections.defaultdict(dict)
for (i,s),d in cand.items():
    rows=sorted(d.values(),key=lambda t:-(t[0]*math.log(2+pop(recs[str(t[1])]))))[:10]
    res=[];seen=set()
    for c,rid in rows:
        r=recs[str(rid)];nt=r[0].lower()[:30]
        if nt in seen:continue
        seen.add(nt);yr=int(r[1]) if (r[1] or '').isdigit() else 0
        res.append([r[0][:80],yr,clean(names.get(str(r[3][0]),'')) if r[3] else '',pop(r),c,rid,r[2] or 0])
    res.sort(key=lambda t:t[3])
    out[i][s]=res
os.makedirs(OUT+'/con',exist_ok=True)
sh=collections.defaultdict(dict)
for i,d in out.items():sh[i%128][i]=d
for b,d in sh.items():json.dump(d,open(f'{OUT}/con/{b}.json','w'),separators=(',',':'),ensure_ascii=False)
R=[i for i,n in enumerate(nodes) if n[1]=='Randy Brecker'][0]
for s,rows in out[R].items():print(s,[ (r[0],r[3],r[4]) for r in rows])
