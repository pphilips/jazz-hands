import pickle, json, re, collections, numpy as np, scipy.sparse as sp, sys
from roles import clean_role, PLAYING
keep=pickle.load(open('keep.pkl','rb')); names=json.load(open('/tmp/jx/players.json')); recs=json.load(open('/tmp/jx/records.json'))
ver=json.load(open('/tmp/jx/versions.json'))
R=np.load('res_1000000000.npz'); N=int(sys.argv[1])
order=np.argsort(-R['pr'])[:N]; sel=[int(R['pids'][i]) for i in order]; six={p:i for i,p in enumerate(sel)}
RANDY=[p for p in sel if names[str(p)]=='Randy Brecker'][0]
rows=[];cols=[];yrs=collections.defaultdict(list);j=0;rlist=[]
for r,m in keep.items():
    if len(m)<2: continue
    s=[six[p] for p in m if p in six]
    y=recs[str(r)][1]
    for p in s:
        if y and y.isdigit(): yrs[p].append(int(y))
    if len(s)>=2:
        for p in s: rows.append(p); cols.append(j)
        rlist.append(r); j+=1
B=sp.csr_matrix((np.ones(len(rows)),(rows,cols)),shape=(N,j)); A=(B@B.T).tolil(); A.setdiag(0); A=A.tocsr(); A.eliminate_zeros()
print('edges among sel',A.nnz//2)
# instrument
folds={int(k):int(v) for k,v in json.load(open('/home/user/jazz-hands/data-src/band-folds-20261201.json')).items()}
inst=collections.defaultdict(collections.Counter)
for line in open('/tmp/jx/edges.tsv',encoding='utf-8'):
    p,r,k,role=line.rstrip('\n').split('\t'); p=int(p); p=folds.get(p,p)
    if p in six and k=='S':
        cr=clean_role(role)
        for part in cr.split(', '):
            if part: inst[six[p]][PLAYING.search(part).group(0)]+=1
pickle.dump(dict(sel=sel,A=A,yrs=dict(yrs),inst={k:dict(v) for k,v in inst.items()},RANDY=RANDY,pr=R['pr'][order],deg=R['deg'][order],bt=R['bt'][order],nrec=R['nrec'][order]),open('pruned_%d.pkl'%N,'wb'))
