import pickle,json,collections,numpy as np,igraph as ig,leidenalg as la,re,sys
d=pickle.load(open('pruned_25000.pkl','rb'));A=d['A'].tocsr();A.data[A.data<2]=0;A.eliminate_zeros();sel=d['sel'];N=len(sel)
names=json.load(open('/tmp/jx/players.json'));nm=lambda i:re.sub(r" \(\d+\)","",names[str(sel[i])])
nrec=np.maximum(d['nrec'],1);pr=d['pr']
def part(idx,res):
    S=A[idx][:,idx].tocsr();C=S.tocoo();m=C.row<C.col
    w=C.data[m]/np.sqrt(nrec[idx][C.row[m]]*nrec[idx][C.col[m]])
    g=ig.Graph(n=len(idx),edges=list(zip(C.row[m].tolist(),C.col[m].tolist())),edge_attrs={'weight':w.tolist()})
    p=np.array(la.find_partition(g,la.RBConfigurationVertexPartition,weights='weight',resolution_parameter=res,seed=1,n_iterations=-1).membership)
    return p,S
def fold(p,S,minsz):
    cnt=collections.Counter(p.tolist());big={k for k,v in cnt.items() if v>=minsz}
    if not big: return np.zeros_like(p)
    for _ in range(3):
        for i in range(len(p)):
            if p[i] not in big:
                s,e=S.indptr[i],S.indptr[i+1];tot=collections.Counter()
                for t,ww in zip(S.indices[s:e],S.data[s:e]):
                    if p[t] in big: tot[p[t]]+=ww
                if tot: p[i]=tot.most_common(1)[0][0]
    rest=[i for i in range(len(p)) if p[i] not in big]
    for i in rest: p[i]=-1   # unattached: 'loose ends'
    keys=[k for k,_ in collections.Counter(p[p>=0].tolist()).most_common()]
    return np.array([keys.index(x) if x>=0 else len(keys) for x in p])
deg=np.diff(A.indptr);root=np.where(deg>0)[0]
path=np.full((N,4),-1)
def rec(idx,level,res,minsz):
    p,S=part(idx,res);p=fold(p,S,minsz)
    path[idx,level]=p
    if level==3: return
    for k in np.unique(p):
        sub=idx[p==k]
        if len(sub)>=60: rec(sub,level+1,1.0,max(8,len(sub)//40))
rec(root,0,0.3,60)
pickle.dump(path,open('tree25.pkl','wb'))
def show(prefix,idx,level,depth):
    if level>3 or depth==0: return
    for k,sz in collections.Counter(path[idx,level].tolist()).most_common():
        if k<0: continue
        mem=idx[path[idx,level]==k];mem=mem[np.argsort(-pr[mem])]
        yrs=[np.percentile([v for v in d['yrs'].get(i,[]) if 1890<v<2027] or [0],10) for i in mem[:200]]
        print('  '*level+f'{prefix}{k}: {sz} {int(np.median(yrs))} '+', '.join(nm(i) for i in mem[:6]))
        show(f'{prefix}{k}.',mem,level+1,depth-1)
show('',root,0,1)
