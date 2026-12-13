"""Adds to each node in core.json how far from home their ties reach:
n[12] = [same inner system, same outer system, same cluster, same galaxy,
elsewhere] counted over bandmates among the 25,000 with 2+ shared records,
and n[13] = [[galaxy index, ties], ...] for the galaxies outside their own."""
import json,pickle,collections,re,os,sys
CORE=os.environ.get('CORE','deep/core.json');OUT=os.environ.get('OUT_CORE',CORE)
core=json.load(open(CORE));recs=json.load(open('/tmp/jx/records.json'))
keep=pickle.load(open('keep.pkl','rb'))
COMP=re.compile(r"(?i)\b(masters?|giants|story|important|recordings|golden|best|collection|anthology|essential|complete|greatest|hits|v\.?a\.?|various|compil)\b")
nodes=core['nodes'];idx={n[0]:i for i,n in enumerate(nodes)}
shared=collections.Counter()
for rid,mm in keep.items():
    ins=sorted({idx[p] for p in mm if p in idx})
    if len(ins)<2 or len(set(mm))>28 or COMP.search(recs[str(rid)][0]):continue
    for a in range(len(ins)):
        for b in range(a+1,len(ins)):shared[(ins[a],ins[b])]+=1
lv=[[0]*5 for _ in nodes];gal=[collections.Counter() for _ in nodes]
K=[n[2].split('.') for n in nodes]
def depth(a,b):
    ka,kb=K[a],K[b];d=0
    while d<min(len(ka),len(kb)) and ka[d]==kb[d]:d+=1
    return d  # 0 other galaxy, 1 galaxy, 2 cluster, 3 outer, 4 inner
for (a,b),c in shared.items():
    if c<2:continue
    d=depth(a,b);slot=4-min(d,4)  # 0 inner .. 4 elsewhere
    lv[a][slot]+=1;lv[b][slot]+=1
    if d==0:gal[a][int(K[b][0])]+=1;gal[b][int(K[a][0])]+=1
for i,n in enumerate(nodes):
    del n[12:]
    n.append(lv[i]);n.append([[g,c] for g,c in gal[i].most_common(4)])
json.dump(core,open(OUT,'w'),separators=(',',':'),ensure_ascii=False)
for nm in ['Elena Barere','Elena Pinderhughes','Randy Brecker','Charles Mingus']:
    i=[j for j,n in enumerate(nodes) if n[1]==nm][0];print(nm,nodes[i][12],[(core['worlds'][g]['n'],c) for g,c in nodes[i][13]])
