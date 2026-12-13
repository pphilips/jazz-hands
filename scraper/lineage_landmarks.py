"""Landmark records for lineage.html: the most reissued jazz albums, a few per
5 years. Usage: python lineage_landmarks.py OUT_JSON INDEX_DIR"""
import json, re, sys
src=sys.argv[2] if len(sys.argv) > 2 else 'index'
recs=json.load(open(f'{src}/records.json')); names=json.load(open(f'{src}/players.json')); ver=json.load(open(f'{src}/versions.json'))
comp=re.compile(r"best of|greatest|collection|complete|essential|anthology|giganti|masters of|very best|hits|compilation|retrospect|platinum|ultimate|definitive|classics|story|years|sessions|integral|chronolog|selected|recordings|portrait|gold|archive|box|live|soundtrack|christmas",re.I)
best={}
for r,t in recs.items():
    if not t[2] or 'Jazz' not in t[5] or set(t[5])-{'Jazz','Blues','Funk / Soul','Latin'} or comp.search(t[0] or ''): continue
    y=t[1]
    if not (y and y.isdigit() and 1917<=int(y)<=2025): continue
    if not t[3]: continue
    lead=re.sub(r"\s*\(\d+\)$","",names.get(str(t[3][0]),''))
    if re.match(r'(various|unknown)',lead,re.I): continue
    v=ver.get(str(t[2]),1)
    if t[2] not in best or v>best[t[2]][0]: best[t[2]]=(v,int(r),t[0],int(y),t[2],lead)
rows=sorted(best.values(),reverse=True)
# per 5-year window keep the top few so old decades get landmarks too
out=[];per={}
for v,r,ti,y,m,l in rows:
    k=y//5
    if per.get(k,0)>=6: continue
    per[k]=per.get(k,0)+1; out.append([r,ti[:80],y,m,l,v])
json.dump(out,open(sys.argv[1],'w'),ensure_ascii=False,separators=(',',':'))
print(len(out)); print([ (x[1],x[2],x[4]) for x in out if x[2]<1950][:20])
