import pickle,json,collections,numpy as np,re,os
from names25 import WORLDS,SCENES
d=pickle.load(open('pruned_25000.pkl','rb'));A=d['A'].tocsr();A.data[A.data<2]=0;A.eliminate_zeros();sel=d['sel'];N=len(sel)
names=json.load(open('/tmp/jx/players.json'));recs=json.load(open('/tmp/jx/records.json'));ver=json.load(open('/tmp/jx/versions.json'))
keep=pickle.load(open('keep.pkl','rb'));path=pickle.load(open('tree25.pkl','rb'))
clean=lambda n: re.sub(r"\*$","",re.sub(r"\s*\(\d+\)$","",n)).strip()
pr=d['pr']
ok=(path[:,0]>=0)&(path[:,0]<=15)
keepidx=np.where(ok)[0];new=-np.ones(N,int);new[keepidx]=np.arange(len(keepidx));M=len(keepidx)
P=path[keepidx]
A=A[keepidx][:,keepidx].tocsr()
def key(p,l): return '.'.join(str(int(x)) for x in p[:l+1])
# clusters
cl={}
for l in range(4):
    for i in range(M):
        if P[i,l]<0: continue
        cl.setdefault(key(P[i],l),[]).append(i)
def yrs(i): 
    y=sorted(v for v in d['yrs'].get(int(keepidx[i]),[]) if 1890<=v<=2026); return y[len(y)//10] if y else 0
YR=np.array([yrs(i) for i in range(M)])
NM=[clean(names[str(sel[int(keepidx[i])])]) for i in range(M)]
PR=pr[keepidx]
def auto(mem):
    top=sorted(mem,key=lambda i:-PR[i])[:2]
    return ' & '.join(NM[i] for i in top) if len(top)>1 else NM[top[0]]
clusters=[]
for k,mem in cl.items():
    parts=[int(x) for x in k.split('.')];l=len(parts)-1
    if l==0: n=WORLDS[parts[0]][0]
    elif l==1 and parts[1] in SCENES.get(parts[0],{}): n=SCENES[parts[0]][parts[1]]
    else: n=auto(mem)
    # skip a level that has a single child equal to itself
    y=sorted(YR[mem][YR[mem]>0]);yr=[int(np.percentile(y,25)),int(np.percentile(y,75))] if len(y) else [0,0]
    top=[int(i) for i in sorted(mem,key=lambda i:-PR[i])[:5]]
    clusters.append(dict(k=k,l=l,n=n,size=len(mem),yr=yr,top=top))
# inter-child ties per parent (lowest common ancestor)
C=A.tocoo();m=C.row<C.col;r,c,w=C.row[m],C.col[m],C.data[m]
ties=collections.defaultdict(float)
for l in range(4):
    same=np.all(P[r,:l]==P[c,:l],axis=1) if l>0 else np.ones(len(r),bool)
    diff=same&(P[r,l]!=P[c,l])&(P[r,l]>=0)&(P[c,l]>=0)
    for a,b,ww in zip(r[diff],c[diff],w[diff]):
        ka,kb=key(P[a],l),key(P[b],l);ties[(min(ka,kb),max(ka,kb))]+=ww
tie_list=[[a,b,round(v)] for (a,b),v in ties.items() if v>=4]
# bridge score across worlds
W=np.zeros((M,16));np.add.at(W,(r,P[c,0]),w);np.add.at(W,(c,P[r,0]),w)
k=W.sum(1);Pc=1-((W/np.maximum(k,1)[:,None])**2).sum(1);bs=Pc*np.log1p(k);brank=np.empty(M,int);brank[np.argsort(-bs)]=np.arange(M)
# per-scene mix (level 1) per node
skeys=sorted({key(P[i],1) for i in range(M)});six={s:j for j,s in enumerate(skeys)};SC=np.array([six[key(P[i],1)] for i in range(M)])
# records per player and shared examples
prec=collections.defaultdict(set)
kp={int(sel[int(keepidx[i])]):i for i in range(M)}
for rid,mm in keep.items():
    for p in mm:
        if p in kp: prec[kp[p]].add(rid)
pop=lambda rr: ver.get(str(recs[str(rr)][2]),1) if recs[str(rr)][2] else 1
def ex(i,j):
    s=prec[i]&prec[j]
    if not s: return None
    rr=max(s,key=lambda rr:(pop(rr),-int(recs[str(rr)][1] or 9999)));t=recs[str(rr)]
    return [t[0][:70],int(t[1]) if (t[1] or '').isdigit() else 0]
myid={i:int(sel[int(keepidx[i])]) for i in range(M)}
nodes=[];detail=collections.defaultdict(dict)
for i in range(M):
    s,e=A.indptr[i],A.indptr[i+1];nb=A.indices[s:e];ww=A.data[s:e]
    tot=collections.Counter()
    for t,x in zip(nb,ww): tot[SC[t]]+=x
    mix=[]
    for sc,v in tot.most_common(5):
        msk=SC[nb]==sc;j=int(nb[msk][np.argmax(ww[msk])]);mix.append([skeys[sc],int(v),j,int(A[i,j])])
    nodes.append([myid[i],NM[i],key(P[i],3 if P[i,3]>=0 else 2 if P[i,2]>=0 else 1),round(float(PR[i])*1e6,1),int(YR[i]),int(d['deg'][int(keepidx[i])]),int(brank[i]),int(k[i]),mix])
    rl=sorted(prec[i],key=lambda rr:(myid[i] not in recs[str(rr)][3],-pop(rr)))[:8]
    detail[int(P[i,0])][i]=dict(ex=[ex(i,m_[2]) for m_ in mix],rec=[[recs[str(rr)][0][:70],int(recs[str(rr)][1]) if (recs[str(rr)][1] or '').isdigit() else 0,clean(names.get(str(recs[str(rr)][3][0]),'')) if recs[str(rr)][3] else '',pop(rr)] for rr in rl])
# backbone links: each node's 3 strongest ties
bb=set()
for i in range(M):
    s,e=A.indptr[i],A.indptr[i+1];idx=A.indices[s:e];ww=A.data[s:e]
    for t in idx[np.argsort(-ww)[:3]]: bb.add((min(i,int(t)),max(i,int(t))))
links=[[a,b,int(A[a,b])] for a,b in sorted(bb)]
os.makedirs('deep',exist_ok=True)
json.dump(dict(worlds=[dict(n=v[0],c=v[1]) for k_,v in sorted(WORLDS.items())],clusters=clusters,ties=tie_list,nodes=nodes,links=links),open('deep/raw.json','w'),separators=(',',':'))
for wd,dd in detail.items(): json.dump(dd,open(f'deep/w{wd}.json','w'),separators=(',',':'))
print('nodes',M,'clusters',len(clusters),'ties',len(tie_list),'links',len(links))
o=np.argsort(-bs)[:15];print([NM[i] for i in o]);R=NM.index('Randy Brecker');print('randy',brank[R])
