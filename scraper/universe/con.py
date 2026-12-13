"""Constellations: for each player, up to 6 clusters (third level: galaxy.cluster.cluster)
outside their own that they share the most records with (2+ records), the bandmate they share
most with there, and up to 8 records with them and players from that cluster
(sorted by reissues, so the page's Deep cuts / Ken Burns slider can pick 3).
Writes OUT/con/<node index % 128>.json: {index: [[key, records, partner index, rows]]},
rows = [title, year, leader, reissues, players from the cluster, rid, master]."""
import json,pickle,collections,math,re,os
OUT=os.environ.get('OUT','../../data/universe')
core=json.load(open(os.environ.get('CORE','deep/core.json')))
names=json.load(open('/tmp/jx/players.json'));recs=json.load(open('/tmp/jx/records.json'));ver=json.load(open('/tmp/jx/versions.json'))
keep=pickle.load(open('keep.pkl','rb'))
COMP=re.compile(r"(?i)\b(masters?|giants|story|important|recordings|golden|best|collection|classic albums|portrait|anthology|essential|complete|spectrum|world of|songs of|greatest|hits|years|sessions 19|19\d\d ?[-–] ?19\d\d|the permanent|legends?|history|treasury|archives?|radio|broadcasts?|live at the|in concert|v\.?a\.?|various|compil|retrospective|definitive|ultimate|platinum|gold|centennial|tribute|box|the very|jazz club|jazz in|great jazz)\b")
clean=lambda s:re.sub(r" \(\d+\)$","",s)
nodes=core['nodes'];idx={n[0]:i for i,n in enumerate(nodes)}
ck=[ '.'.join(n[2].split('.')[:3]) for n in nodes]
pop=lambda r:ver.get(str(r[2]),1) if r[2] else 1
nrec=collections.defaultdict(collections.Counter)    # i -> cluster -> records shared
pair=collections.defaultdict(collections.Counter)    # (i,cluster) -> j -> records
cand=collections.defaultdict(dict)                   # (i,cluster) -> master -> (cnt,rid)
for rid,mm in keep.items():
    r=recs[str(rid)];ins=list({idx[p] for p in mm if p in idx})
    if len(ins)<2 or len(set(mm))>28 or COMP.search(r[0]):continue
    by=collections.defaultdict(list)
    for j in ins:by[ck[j]].append(j)
    mk=r[2] or -rid
    for i in ins:
        for c,js in by.items():
            if c==ck[i]:continue
            nrec[i][c]+=1
            pc=pair[(i,c)]
            for j in js:pc[j]+=1
            o=cand[(i,c)].get(mk)
            if not o or len(js)>o[0]:cand[(i,c)][mk]=(len(js),rid)
out=collections.defaultdict(dict)
for i,cs in nrec.items():
    rowsout=[]
    top=cs.most_common(6);top=[t for t in top if t[1]>=2] or top[:1]
    for c,k in top:
        partner=pair[(i,c)].most_common(1)[0][0]
        rows=sorted(cand[(i,c)].values(),key=lambda t:-(t[0]*math.log(2+pop(recs[str(t[1])]))))[:14]
        res=[];seen=set()
        for cnt,rid in rows:
            r=recs[str(rid)];nt=r[0].lower()[:30]
            if nt in seen:continue
            seen.add(nt);yr=int(r[1]) if (r[1] or '').isdigit() else 0
            res.append([r[0][:80],yr,clean(names.get(str(r[3][0]),'')) if r[3] else '',pop(r),cnt,rid,r[2] or 0])
            if len(res)>=8:break
        res.sort(key=lambda t:t[3])
        rowsout.append([c,k,partner,res])
    out[i]=rowsout
os.makedirs(OUT+'/con',exist_ok=True)
sh=collections.defaultdict(dict)
for i,d in out.items():sh[i%128][i]=d
for b in range(128):json.dump(sh.get(b,{}),open(f'{OUT}/con/{b}.json','w'),separators=(',',':'),ensure_ascii=False)
C={c['k']:c['n'] for c in core['clusters']}
for nm in ['Elena Pinderhughes','Charles Mingus','Randy Brecker']:
    i=[j for j,n in enumerate(nodes) if n[1]==nm][0]
    print(nm,[(C.get(c,c),k,nodes[p][1],len(rr)) for c,k,p,rr in out[i]])
print('players with 4:',sum(len(v)>=4 for v in out.values()),'of',len(nodes))
