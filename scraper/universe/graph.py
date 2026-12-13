import pickle, json, numpy as np, scipy.sparse as sp, networkit as nk, time, sys
keep=pickle.load(open('keep.pkl','rb')); names=json.load(open('/tmp/jx/players.json'))
MAXL=int(sys.argv[1]) if len(sys.argv)>1 else 10**9
pids=sorted({p for m in keep.values() for p in m}); ix={p:i for i,p in enumerate(pids)}
rows=[];cols=[];j=0
for r,m in keep.items():
    if len(m)<2 or len(m)>MAXL: continue
    for p in m: rows.append(ix[p]); cols.append(j)
    j+=1
B=sp.csr_matrix((np.ones(len(rows),np.float32),(rows,cols)),shape=(len(pids),j))
A=(B@B.T).tocsr(); A.setdiag(0); A.eliminate_zeros()
n=A.shape[0]; deg=np.diff(A.indptr); wdeg=np.asarray(A.sum(1)).ravel(); nrec=np.asarray(B.sum(1)).ravel()
print('records',j,'nodes with edges',(deg>0).sum(),'edges',A.nnz//2)
nm=lambda i: names.get(str(pids[i]),'?')
def top(v,label,k=10):
    o=np.argsort(-v)[:k]; print('\n'+label); [print(f'  {r+1:2d}. {nm(i)} ({v[i]:.4g}; deg {deg[i]}, recs {int(nrec[i])})') for r,i in enumerate(o)]
top(deg.astype(float),'DEGREE (distinct bandmates)'); top(wdeg,'WEIGHTED DEGREE (sum of shared records)')
top(nrec,'RECORDS')
# networkit graph
C=sp.triu(A).tocoo(); G=nk.Graph(n,weighted=True); G.addEdges((C.data.astype(float),(C.row,C.col)))
cc=nk.components.ConnectedComponents(G); cc.run(); print('largest comp', max(cc.getComponentSizes().values()))
t=time.time(); pr=nk.centrality.PageRank(G,damp=0.85,tol=1e-9); pr.run(); top(np.array(pr.scores()),'PAGERANK (weighted)'); print(time.time()-t)
t=time.time(); ev=nk.centrality.EigenvectorCentrality(G,tol=1e-9); ev.run(); top(np.array(ev.scores()),'EIGENVECTOR (weighted)'); print(time.time()-t)
Gu=nk.Graph(G,weighted=False,directed=False)
t=time.time(); bt=nk.centrality.EstimateBetweenness(Gu,int(sys.argv[2]) if len(sys.argv)>2 else 2000,True,True); bt.run(); b=np.array(bt.scores()); top(b,'BETWEENNESS (2000 sampled sources, unweighted hops)'); print(time.time()-t)
np.savez('res_%d.npz'%MAXL,pids=np.array(pids),deg=deg,wdeg=wdeg,pr=np.array(pr.scores()),ev=np.array(ev.scores()),bt=b,nrec=nrec)
