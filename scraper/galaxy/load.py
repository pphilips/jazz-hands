import json, re, sys, collections, numpy as np, scipy.sparse as sp, pickle

from roles import clean_role
src='/tmp/jx/'
recs=json.load(open(src+'records.json')); names=json.load(open(src+'players.json'))
folds={int(k):int(v) for k,v in json.load(open('/home/user/jazz-hands/data-src/band-folds-20261201.json')).items()}
skip=re.compile(r"^(various|unknown|anonymous|no artist|traditional)",re.I)
comp=re.compile(r"best of|greatest|collection|complete|essential|anthology|giganti|masters of|very best|hits|compilation|retrospect|platinum|ultimate|definitive|classics",re.I)
lineup=collections.defaultdict(set)
for line in open(src+'edges.tsv',encoding='utf-8'):
    p,r,k,role=line.rstrip('\n').split('\t')
    if k!='L' and not clean_role(role): continue
    p=int(p); lineup[int(r)].add(folds.get(p,p))
stats=collections.Counter()
keep={}
for r,m in lineup.items():
    t=recs[str(r)]
    leadnames=[names.get(str(x),'') for x in t[3]]
    if any(skip.match(n) for n in leadnames) or not t[3]: stats['various/noleader']+=1; continue
    if comp.search(t[0]): stats['comp-title']+=1; continue
    keep[r]=m
sizes=np.array([len(m) for m in keep.values()])
print(stats, 'kept',len(keep), 'size pctl', np.percentile(sizes,[50,90,99,99.9]), sizes.max())
print('pair work', (sizes.astype(np.int64)**2).sum())
pickle.dump(keep,open('/tmp/cent/keep.pkl','wb'))
