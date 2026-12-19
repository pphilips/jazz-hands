/* Jazz Hands: the jazz universe. About 25,000 of the most connected players from the
 * Discogs dump, grouped by who records with whom: galaxies, clusters and
 * systems, down to individual stars. Height is time (earlier players lower).
 * Open a group for its crate of defining records; tap a player for their
 * constellation: the scenes they reach and records they made there.
 * Data: data/universe/ (built offline by scraper/universe/, see its README).
 * URL state: ?c=<group key> or ?p=<Name-Slug>.<discogs id>. */
(function () {
"use strict";
const DATA='data/universe/';
// The deploy stores these files gzipped (path + ".gz") to stay under the Pages
// size cap; unpack them here. Falls back to plain .json (local copies).
let GZ=null;
const unpack=async r=>{const b=new Uint8Array(await r.arrayBuffer());if(b[0]!==0x1f||b[1]!==0x8b)return JSON.parse(new TextDecoder().decode(b));
  return new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).json()};
// (a host without the .gz may redirect elsewhere or be blocked by the page's CSP: that counts as missing too)
const tryGz=async url=>{try{const r=await fetch(url+'.gz');return r.ok?r:null}catch(e){return null}};
const getJSON=async url=>{if(GZ!==false){const r=await tryGz(url);if(r){GZ=true;return unpack(r)}if(GZ===true)throw new Error(`${url}.gz missing`);GZ=false}
  const r=await fetch(url);if(!r.ok)throw new Error(`${url}: ${r.status}`);return r.json()};
// Players outside the 25,000 come from the per-player files the Records page uses (data/dump, built by
// the Pages Action). Branch previews on githack read the deployed copies. Same .gz-or-.json rule, tracked apart.
const DUMP=/(^|\.)githack\.com$/.test(location.hostname)?'https://pphilips.github.io/jazz-hands/data/dump/':'data/dump/';let DGZ=null;
const dumpJSON=async path=>{const url=DUMP+path;if(DGZ!==false){const r=await tryGz(url);if(r){DGZ=true;return unpack(r)}if(DGZ===true)throw new Error(`${url}.gz missing`);DGZ=false}
  const r=await fetch(url);if(!r.ok)throw new Error(`${url}: ${r.status}`);return r.json()};
const store={get(k){try{return JSON.parse(localStorage.getItem(k))}catch{return null}},set(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch{}}};
const $=id=>document.getElementById(id);
const cv=$('c'),ov=$('ov'),oc=ov.getContext('2d'),card=$('card'),q=$('q'),hits=$('hits'),h1=$('h1'),sub=$('sub'),crumbs=$('crumbs');
const ctl='<button class="fold" aria-label="Show or hide details">▾</button><button class="x" aria-label="Close">×</button>';
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const RM=matchMedia('(prefers-reduced-motion: reduce)').matches;
let D,N,VN=-1,VIS=null,CL,KIDS,byPr,P,COLS,W=0,H=0,sel=-1,hl=new Set(),focus='';
const Y0=1915,Y1=2025;
const parentKey=k=>k.includes('.')?k.slice(0,k.lastIndexOf('.')):'';
const under=(nk,k)=>k===''||nk===k||nk.startsWith(k+'.');
// ---------- three.js scene ----------
const renderer=new THREE.WebGLRenderer({canvas:cv,antialias:false});renderer.setPixelRatio(Math.min(2,devicePixelRatio||1));renderer.setClearColor(0x07060a);
const scene=new THREE.Scene(),cam=new THREE.PerspectiveCamera(55,1,1,20000);
const orbit={target:new THREE.Vector3(),theta:0.4,phi:0.75,dist:2300};
let fly=null;
function placeCam(){const o=orbit,sp=Math.sin(o.phi),cp=Math.cos(o.phi),st=Math.sin(o.theta),ct=Math.cos(o.theta);cam.position.set(o.target.x+o.dist*sp*st,o.target.y+o.dist*cp,o.target.z+o.dist*sp*ct);
 // up = direction of decreasing tilt, so the view turns smoothly all the way over the poles
 cam.up.set(-cp*st,sp,-cp*ct);cam.lookAt(o.target)}
const wrapPhi=p=>{p=(p+Math.PI)%(2*Math.PI);if(p<0)p+=2*Math.PI;return p-Math.PI};
const _r=new THREE.Vector3(),_u=new THREE.Vector3();
function pan(dx,dy){const k=orbit.dist*0.0011*(800/H);_r.setFromMatrixColumn(cam.matrixWorld,0);_u.setFromMatrixColumn(cam.matrixWorld,1);orbit.target.addScaledVector(_r,-dx*k).addScaledVector(_u,dy*k)}
function flyTo(p,dist,dur=1400,hs,th){const s={x:orbit.target.x,y:orbit.target.y,z:orbit.target.z,d:orbit.dist,ph:orbit.phi,hs:HS,th:orbit.theta};const e={x:p.x,y:p.y,z:p.z,d:dist,ph:0,hs:hs??HS,th:th??orbit.theta};orbit.phi=wrapPhi(orbit.phi);s.ph=orbit.phi;e.ph=orbit.phi;
 if(RM)dur=0;fly={s,e,t0:performance.now(),dur}}
function glowTex(){const c=document.createElement('canvas');c.width=c.height=64;const g=c.getContext('2d');const gr=g.createRadialGradient(32,32,0,32,32,32);
 gr.addColorStop(0,'rgba(255,255,255,1)');gr.addColorStop(0.18,'rgba(255,255,255,0.85)');gr.addColorStop(0.45,'rgba(255,255,255,0.18)');gr.addColorStop(1,'rgba(255,255,255,0)');g.fillStyle=gr;g.fillRect(0,0,64,64);return new THREE.CanvasTexture(c)}
const mat=new THREE.ShaderMaterial({transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,uniforms:{tex:{value:glowTex()},scale:{value:1},uC:{value:new THREE.Vector3()},uR:{value:1000}},
 vertexShader:`attribute float size;attribute vec3 color;attribute float alpha;varying vec3 vC;varying float vA;uniform float scale;uniform vec3 uC;uniform float uR;
  void main(){vC=color;vec4 wp=modelMatrix*vec4(position,1.0);vA=alpha>1.5?1.0:alpha*clamp(1.35-distance(wp.xz,uC.xz)/uR,0.07,1.0);vec4 mv=modelViewMatrix*vec4(position,1.0);gl_PointSize=clamp(size*scale*900.0/-mv.z,2.2,72.0);gl_Position=projectionMatrix*mv;}`,
 fragmentShader:`uniform sampler2D tex;varying vec3 vC;varying float vA;void main(){vec4 t=texture2D(tex,gl_PointCoord);gl_FragColor=vec4(vC*t.rgb,t.a*vA);}`});
let geo,pts,lines,rings;
getJSON(DATA+'core.json').then(init);
function init(d){
 D=d;VN=D.nodes.length;N=VN+1;$('load').remove();
 // one spare star at the end for a visitor from outside the 25,000 (parked far away until used)
 D.nodes.push([0,'',D.nodes[0][2],0,0,0,0,0,[],1e6,1e6,0,[],[]]);
 CL=new Map(D.clusters.map(c=>[c.k,c]));// Galaxies and clusters have hand-written names; the two system levels below
 // are named after their single most connected player: outer, then inner.
 for(const c of D.clusters)if(c.l>=2&&c.top&&c.top.length)c.n=`${c.l===2?'Outer':'Inner'} ${D.nodes[c.top[0]][1]}`;CL.set('',{k:'',l:-1,n:'All jazz',size:VN});
 KIDS=new Map();for(const c of D.clusters){const p=parentKey(c.k);if(!KIDS.has(p))KIDS.set(p,[]);KIDS.get(p).push(c)}
 byPr=D.nodes.map((n,i)=>i).filter(i=>i!==VN).sort((a,b)=>D.nodes[b][3]-D.nodes[a][3]);
 // Same names: the most connected player keeps the plain name ("Bill Evans" the pianist);
 // the others get the decade they started, plus their cluster if that still clashes.
 {const by=new Map();D.nodes.forEach((n,i)=>{if(!by.has(n[1]))by.set(n[1],[]);by.get(n[1]).push(i)});
  const dec=n=>n[4]?`${Math.floor(n[4]/10)*10}s`:'';
  for(const ids of by.values()){if(ids.length<2)continue;ids.sort((a,b)=>D.nodes[b][3]-D.nodes[a][3]);const rest=ids.slice(1).map(i=>D.nodes[i]),dc={};
   rest.forEach(n=>dc[dec(n)]=(dc[dec(n)]||0)+1);
   rest.forEach(n=>{const d=dec(n),sc=(CL.get(n[2].split('.').slice(0,2).join('.'))||{}).n;n[1]+=` (${d&&dc[d]===1?d:[d,sc].filter(Boolean).join(', ')})`})}}
 place();build();
 const R=D.nodes.findIndex(n=>n[1]==='Randy Brecker');
 D.headline=`25,000 players, grouped by who records with whom. Tap a group to fly in.`;
 addEventListener('resize',resize);resize();bind();addEventListener('popstate',()=>route(false));route(true);requestAnimationFrame(loop);
}
// ---------- placement: angle = world › scene › circle, radius = debut year ----------
const YH=yr=>(Math.max(Y0,Math.min(Y1,yr))-1970);   // time units; the group G stretches them by HS
let HS=2.5;const G=new THREE.Group();
// height per year adapts to the view: a cluster's middle 80% of years spans ~0.8 of its children's typical radius
function hsFor(k){const f=CL.get(k),ks=KIDS.get(k)||[];const rs=ks.map(c=>c.r).sort((a,b)=>a-b);const r=rs.length?rs[rs.length>>1]:f.r*0.5;return Math.max(0.15,Math.min(8,(k?0.8:1.3)*r/Math.max(20,f.h1-f.h0)))}
function place(){
 const members=new Map();D.nodes.forEach((n,i)=>{(members.get(n[2])||members.set(n[2],[]).get(n[2])).push(i)});
 let s=12345;const rnd=()=>(s=(s*16807)%2147483647)/2147483647;const gauss=()=>{let u=0;for(let i=0;i<4;i++)u+=rnd();return u-2};
 const leafMed=new Map();for(const [k,ids] of members){const y=ids.map(i=>D.nodes[i][4]).filter(Boolean).sort((a,b)=>a-b);leafMed.set(k,y.length?y[y.length>>1]:1975)}
 P=new Float32Array(N*3);
 D.nodes.forEach((n,i)=>{const yr=(n[4]||leafMed.get(n[2]))+gauss()*1.2;P[i*3]=n[9];P[i*3+1]=YH(yr);P[i*3+2]=n[10]});
 for(const c of [...D.clusters,CL.get('')]){if(c.k===''){c.x=0;c.y=0;c.r=1000}
  const ys=[];for(const [kk,ids] of members)if(under(kk,c.k))for(const i of ids)ys.push(P[i*3+1]);ys.sort((a,b)=>a-b);
  c.h=ys.length?ys[ys.length>>1]:0;c.h0=ys.length?ys[Math.floor(ys.length*0.1)]:0;c.h1=ys.length?ys[Math.floor(ys.length*0.9)]:0;
  c.p=new THREE.Vector3(c.x,c.h,c.y);c.ext=c.r}
}
function build(){
 geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.BufferAttribute(P,3));
 const size=new Float32Array(N),alpha=new Float32Array(N);COLS=new Float32Array(N*3);
 D.nodes.forEach((n,i)=>{size[i]=2.2+Math.sqrt(n[3])*0.55;alpha[i]=1});
 geo.setAttribute('size',new THREE.BufferAttribute(size,1));geo.setAttribute('alpha',new THREE.BufferAttribute(alpha,1));geo.setAttribute('color',new THREE.BufferAttribute(COLS,3));
 scene.add(G);pts=new THREE.Points(geo,mat);G.add(pts);paint();
 // dust: faint unlabelled specks for depth
 const dn=6000,dp=new Float32Array(dn*3);let s=7;const r=()=>(s=(s*16807)%2147483647)/2147483647;
 for(let i=0;i<dn;i++){const rr=Math.sqrt(r())*2600,th=r()*6.283;dp[i*3]=rr*Math.cos(th);dp[i*3+1]=(r()-0.5)*700;dp[i*3+2]=rr*Math.sin(th)}
 const dg=new THREE.BufferGeometry();dg.setAttribute('position',new THREE.BufferAttribute(dp,3));scene.add(new THREE.Points(dg,new THREE.PointsMaterial({color:0x4a4038,size:1.2,sizeAttenuation:false,transparent:true,opacity:0.6})));
 rings=new THREE.Group();G.add(rings);
 lines=new THREE.LineSegments(new THREE.BufferGeometry(),new THREE.LineBasicMaterial({color:0xffffff,transparent:true,opacity:0.7,blending:THREE.AdditiveBlending}));G.add(lines);
}
const PAL=['#f2a600','#4fb3d9','#e85d4a','#9ccc65','#c792ea','#ff8fab','#4fd1b0','#d4a373','#7aa2f7','#ffcf5c'];
function paint(){const c=new THREE.Color(),L=focus?focus.split('.').length:0;const ks=KIDS.get(focus)||[];const idx=new Map(ks.slice().sort((a,b)=>b.size-a.size).map((k,i)=>[k.k,i]));
 if(!TC){TC=new Float32Array(N*3);TA=new Float32Array(N)}const a=TA;
 D.nodes.forEach((n,i)=>{const w=+n[2].split('.')[0];let col=D.worlds[w].c,al=1;
  if(focus){if(!under(n[2],focus)){al=0.5}else{const ck=n[2].split('.').slice(0,L+1).join('.');if(idx.has(ck))col=PAL[idx.get(ck)%PAL.length]}}
  if(sel>=0){const k3=n[2].split('.').slice(0,3).join('.');if(CCOL.has(k3))col=CCOL.get(k3);al=hl.has(i)||SCN.has(k3)?2:al*0.12}else if(sel<0&&recHL)al=recHL.has(i)?1:al*0.16;c.set(col);TC[i*3]=c.r;TC[i*3+1]=c.g;TC[i*3+2]=c.b;a[i]=al});
 if(!VIS)TA[VN]=0;
 if(!painted){COLS.set(TC);geo.getAttribute('alpha').array.set(TA);painted=true}fadeN=45}
let TC=null,TA=null,painted=false,fadeN=0;
// ease colours and brightness toward their targets over ~0.7 s instead of switching at once
function fadeStep(){if(fadeN<=0)return;fadeN--;const k=fadeN?0.12:1,A=geo.getAttribute('alpha').array;
 for(let i=0;i<N*3;i++)COLS[i]+=(TC[i]-COLS[i])*k;for(let i=0;i<N;i++)A[i]+=(TA[i]-A[i])*k;
 geo.getAttribute('color').needsUpdate=true;geo.getAttribute('alpha').needsUpdate=true;
 for(const o of rings.children){const m=o.material;if(m.opacity<o.userData.op)m.opacity=Math.min(o.userData.op,m.opacity+o.userData.op/30)}}
// Keep what's framed clear of the header, and on wide screens of the card on the right.
let VTOP=0,VX=0,VY=0;
// space the header and (on phones) the card take from the view; the scene centres in what is left
function vis(){const top=Math.min(H*0.4,document.querySelector('header').getBoundingClientRect().bottom);const bot=W<=700&&!card.hidden?Math.max(0,H-card.getBoundingClientRect().top):0;return {top,bot}}
// camera distance that fits these points in the part of the screen left free by the header and card, at the current angle
function fitView(ctr,pts,th=orbit.theta){const o=orbit,sp=Math.sin(o.phi),cp=Math.cos(o.phi),st=Math.sin(th),ct=Math.cos(th);
 const back=new THREE.Vector3(sp*st,cp,sp*ct),up=new THREE.Vector3(-cp*st,sp,-cp*ct),right=new THREE.Vector3().crossVectors(up,back);
 const v=vis(),visW=W-(W>700&&!card.hidden?card.offsetWidth+16:0),visH=H-v.top-(W<=700?Math.max(v.bot,100):0);
 const tv=Math.tan(cam.fov*Math.PI/360),ty=tv*Math.max(0.3,visH/H)*0.84,tx=tv*(W/H)*(visW/W)*0.84;let d=80;
 // recentre on the middle of what's on screen, then back off until it all fits
 let x0=1e9,x1=-1e9,y0=1e9,y1=-1e9;for(const p of pts){const q=p.clone().sub(ctr),x=q.dot(right),y=q.dot(up);x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y)}
 const c=ctr.clone().addScaledVector(right,(x0+x1)/2).addScaledVector(up,(y0+y1)/2);
 for(const p of pts){const q=p.clone().sub(c),z=q.dot(back);d=Math.max(d,z+Math.abs(q.dot(right))/tx,z+Math.abs(q.dot(up))/ty)}return {c,d,th}}
// turn the view (about the time axis) to whichever angle lets these points fill the screen best; small turns win ties
function bestTurn(ctr,pts){let best=fitView(ctr,pts);const d0=best.d;for(let i=1;i<36;i++){const dt=(i<18?i:i-36)*Math.PI/18,f=fitView(ctr,pts,orbit.theta+dt);if(f.d*(1+Math.abs(dt)*0.03)<best.d*(1+Math.abs(best.th-orbit.theta)*0.03))best=f}return best.d<d0*0.93?best:fitView(ctr,pts)}
const ringPts=(c,hs,k=1)=>{const p=cP(c,hs);return [...Array(12)].map((_,i)=>p.clone().add(new THREE.Vector3(c.r*k*Math.cos(i/12*6.283),0,c.r*k*Math.sin(i/12*6.283))))};
function applyOffset(){cam.setViewOffset(W,H,VX,VY,W,H);cam.updateProjectionMatrix()}
function resize(){W=innerWidth;H=innerHeight;renderer.setSize(W,H,false);cam.aspect=W/H;VTOP=vis().top;VY=-VTOP*0.45;applyOffset();const d=devicePixelRatio||1;ov.width=W*d;ov.height=H*d;oc.setTransform(d,0,0,d,0,0);mat.uniforms.scale.value=Math.min(1.4,H/800)}
// ---------- input ----------
function bind(){
 const ptrs=new Map();let moved=0,pinch0=0,dist0=0,mid0=null,panBtn=false;
 cv.addEventListener('contextmenu',e=>e.preventDefault());
 cv.addEventListener('pointerdown',e=>{cv.setPointerCapture(e.pointerId);ptrs.set(e.pointerId,[e.clientX,e.clientY]);moved=0;fly=null;panBtn=e.button===2||e.button===1||e.shiftKey||e.ctrlKey||e.metaKey;
  if(ptrs.size===2){const [a,b]=[...ptrs.values()];pinch0=Math.hypot(a[0]-b[0],a[1]-b[1]);dist0=orbit.dist;mid0=[(a[0]+b[0])/2,(a[1]+b[1])/2]}});
 cv.addEventListener('pointermove',e=>{if(!ptrs.has(e.pointerId))return;const p=ptrs.get(e.pointerId),dx=e.clientX-p[0],dy=e.clientY-p[1];ptrs.set(e.pointerId,[e.clientX,e.clientY]);moved+=Math.abs(dx)+Math.abs(dy);
  if(ptrs.size===1){if(panBtn)pan(dx,dy);else{const flip=Math.sin(orbit.phi)<0?-1:1;orbit.theta-=dx*0.005*flip;orbit.phi=wrapPhi(orbit.phi-dy*0.005)}}
  else if(ptrs.size===2){const [a,b]=[...ptrs.values()];const d=Math.hypot(a[0]-b[0],a[1]-b[1]);if(pinch0)orbit.dist=Math.max(40,Math.min(5000,dist0*pinch0/d));
   const m=[(a[0]+b[0])/2,(a[1]+b[1])/2];if(mid0){pan((m[0]-mid0[0]),(m[1]-mid0[1]));mid0=m}}});
 const up=e=>{const was=ptrs.size;ptrs.delete(e.pointerId);if(ptrs.size<2){pinch0=0;mid0=null;if(was===2)moved=99}if(was===1&&moved<8)tap(e.clientX,e.clientY)};
 cv.addEventListener('pointerup',up);cv.addEventListener('pointercancel',e=>{ptrs.delete(e.pointerId)});
 cv.addEventListener('wheel',e=>{e.preventDefault();fly=null;if(e.ctrlKey){orbit.dist=Math.max(40,Math.min(5000,orbit.dist*Math.exp(e.deltaY*0.01)))}else if(Math.abs(e.deltaX)>Math.abs(e.deltaY)*1.5&&e.deltaMode===0){pan(-e.deltaX,0)}else orbit.dist=Math.max(40,Math.min(5000,orbit.dist*Math.exp(e.deltaY*0.0012)))},{passive:false});
 addEventListener('keydown',e=>{if(document.activeElement===q)return;const m={ArrowLeft:[40,0],ArrowRight:[-40,0],ArrowUp:[0,40],ArrowDown:[0,-40]}[e.key];if(m){fly=null;pan(m[0],m[1])}});
 q.addEventListener('input',search);q.addEventListener('keydown',e=>{if(e.key==='Enter'){const b=hits.querySelector('button');if(b)b.click()}if(e.key==='Escape'){q.value='';hits.innerHTML=''}});
 hits.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;q.value='';hits.innerHTML='';if(b.dataset.v)goVisitor(+b.dataset.v);else goPlayer(+b.dataset.i)});
 crumbs.addEventListener('click',e=>{const b=e.target.closest('button');if(b)setHash(b.dataset.k)});
 card.addEventListener('click',e=>{if(e.target.closest('.x')){if(card.dataset.mode==='player'&&focus)pick(-1);else{card.hidden=true;document.body.classList.remove('open');recHL=null;recSel='';paint()}return}
  if(e.target.closest('.fold')||(card.classList.contains('min')&&!e.target.closest('[data-go],[data-k],[data-rec]'))){card.classList.toggle('min');card.scrollTop=0;return}
  const rb=e.target.closest('[data-rec]');if(rb){pickRec(rb.dataset.rec);return}
  const a=e.target.closest('[data-go]');if(a){goPlayer(+a.dataset.go);return}
  const s=e.target.closest('[data-k]');if(s){pick(-1);setHash(s.dataset.k)}});
}
const v=new THREE.Vector3();
const proj=(x,y,z)=>{v.set(x,y,z).project(cam);return v.z<1?[(v.x+1)/2*W,(1-v.y)/2*H]:null};
let LBOX=[];let SCN=new Set(),CONS=[],CCOL=new Map(),CTX=[],FCTR=null;let KB=store.get('jh:depth');if(typeof KB!=='number')KB=0.5;const CON={};
const conOf=i=>(CON[i%128]||(CON[i%128]=getJSON(`${DATA}con/${i%128}.json`))).then(d=>d[i]||{});let CR=null,recHL=null,recSel='';
const loadCrates=()=>CR||(CR=getJSON(DATA+'crates.json'));
// A group's card works like a constellation: one section per group inside it (in the colours they
// have on the map), each with three of its records picked by the Deep cuts ↔ Ken Burns slider.
// Inner systems have no groups inside, so their sections are their best-connected players.
async function showCrate(k,keepMin){recSel='';recHL=null;if(sel<0)paint();
 const all=await loadCrates();if(focus!==k||sel>=0)return;const secs=groupSecs(k,all);
 if(!secs.length){card.hidden=true;return}
 const min=keepMin?card.classList.contains('min'):W<700;card.dataset.mode='crate';renderCrate(k,secs);card.classList.toggle('min',min);card.hidden=false;document.body.classList.remove('open')}
const byPop=rows=>rows.slice().sort((a,b)=>a[3]-b[3]);
function groupSecs(k,all){const ks=(KIDS.get(k)||[]).slice().sort((a,b)=>b.size-a.size);
 if(ks.length)return ks.map((c,j)=>({k:c.k,n:c.n,sub:`${c.size.toLocaleString()} players`,col:PAL[j%PAL.length],rows:byPop(all[c.k]||[])})).filter(x=>x.rows.length);
 const rows=all[k]||[],c=CL.get(k);
 return (c.top||[]).slice(0,6).map(i=>({i,n:D.nodes[i][1],sub:'',col:'#f3ecdf',rows:byPop(rows.filter(r=>r[4].includes(i)))})).filter(x=>x.rows.length)}
function renderCrate(k,secs){const c=CL.get(k),lvl=['galaxies','clusters','systems','systems','players'][c.l+1]||'groups';
 const kidsOf=(KIDS.get(k)||[]).length;
 const li=(sec,r)=>{const x=asRec(r[0],r[1],r[2],r[6],r[7]),id=`${sec.k??sec.i}|${r[6]}`,on=id===recSel;return `<li class="row${on?' sel':''}"><button class="rb" data-rec="${id}">${sleeve(x)}<span class="t"><i>${esc(r[0])}</i><small>${esc(r[2])}${r[1]?' · '+r[1]:''}</small></span></button>${spBtn(x)}${on?`<div class="lu">With ${r[4].map(i=>`<button class="go" data-go="${i}">${esc(D.nodes[i][1])}</button>`).join(', ')}${r[5]>r[4].length?` and ${r[5]-r[4].length} more`:''}</div>`:''}</li>`};
 card.innerHTML=`${ctl}<h2>${esc(c.n)}</h2><div class="peek"><p class="meta" style="margin:0">${kidsOf?`${secs.length} ${lvl}, with the records that define each`:`Its most connected players and their records here`}</p></div>
 <div class="more"><label class="kb"><span>Deep cuts</span><input type="range" min="0" max="1" step="0.01" value="${KB}" id="kb" aria-label="Deep cuts to Ken Burns"><span>Ken Burns</span></label>
 <ol class="mix con">${secs.map(sec=>`<li class="cs" style="--c:${sec.col}"><div><span class="sc"><button class="go" ${sec.k!==undefined?`data-k="${sec.k}"`:`data-go="${sec.i}"`}>${esc(sec.n)}</button></span> <span class="pc">${sec.sub}</span></div><ol class="recs">${pickFew(sec.rows).map(r=>li(sec,r)).join('')}</ol></li>`).join('')}</ol>
 <p class="meta">Tap a record to light up its players.</p><p class="meta foot"><a href="about.html">About Jazz Hands</a></p></div>`;
 const kb=card.querySelector('#kb');kb.addEventListener('input',()=>{KB=+kb.value;store.set('jh:depth',KB);const st=card.scrollTop,min=card.classList.contains('min');renderCrate(k,secs);card.classList.toggle('min',min);card.scrollTop=st;card.querySelector('#kb').focus()})}
// --- Records: sleeves and Spotify ---------------------------------------------
// Covers come from MusicBrainz / Cover Art Archive, then Deezer, as on the
// Records page, and share its cache in this browser (jh:covers2). Spotify
// buttons start as a search; shell.js points them at the album when
// MusicBrainz knows it.
const RI=new Map();
const asRec=(title,year,artist,rid,master)=>{const r={id:rid,master,title,year,artist};if(rid&&!RI.has(rid))RI.set(rid,r);return r};
const touch=matchMedia('(pointer: coarse)').matches;
const listenQ=r=>`${(r.artist||'').split(/,|&| and /)[0]} ${r.title.replace(/\([^)]*\)|\[[^\]]*\]/g,' ')}`.replace(/\s+/g,' ').trim();
const spHref=r=>touch?`spotify:search:${encodeURIComponent(listenQ(r))}`:`https://open.spotify.com/search/${encodeURIComponent(listenQ(r))}`;
const SPOTIFY_ICON=`<svg class="sp" viewBox="0 0 24 24" aria-hidden="true"><path fill="#1ed760" d="M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0zm5.521 17.34c-.24.359-.66.48-1.021.24-2.82-1.74-6.36-2.101-10.561-1.141-.418.122-.779-.179-.899-.539-.12-.421.18-.78.54-.9 4.56-1.021 8.52-.6 11.64 1.32.42.18.479.659.301 1.02zm1.44-3.3c-.301.42-.841.6-1.262.3-3.239-1.98-8.159-2.58-11.939-1.38-.479.12-1.02-.12-1.14-.6-.12-.48.12-1.021.6-1.141C9.6 9.9 15 10.561 18.72 12.84c.361.181.54.78.241 1.2zm.12-3.36C15.24 8.4 8.82 8.16 5.16 9.301c-.6.179-1.2-.181-1.38-.721-.18-.601.18-1.2.72-1.381 4.26-1.26 11.28-1.02 15.721 1.621.539.3.719 1.02.419 1.56-.299.421-1.02.599-1.559.3z"/></svg>`;
const spBtn=r=>`<a class="spb" href="${esc(spHref(r))}" ${touch?'':'target="_blank" rel="noopener"'} data-sp="${r.id}" data-sp-m="${r.master||''}" aria-label="Play ${esc(r.title)} on Spotify" title="Play on Spotify">${SPOTIFY_ICON}</a>`;
const covers=new Map();
for(const [k,v] of Object.entries(store.get('jh:covers')||{}))if(v)covers.set(+k,v);
for(const [k,v] of Object.entries(store.get('jh:covers2')||{}))if(v||!covers.has(+k))covers.set(+k,v);
let saveT=0;
const saveCovers=()=>{clearTimeout(saveT);saveT=setTimeout(()=>{const old=store.get('jh:covers2')||{};for(const [k,v] of covers)old[k]=v;store.set('jh:covers2',Object.fromEntries(Object.entries(old).slice(-6000)))},500)};
function setCover(rid,url){covers.set(rid,url);saveCovers();
 if(url)document.querySelectorAll(`.art[data-rid="${rid}"]`).forEach(el=>{if(!el.querySelector('img'))el.insertAdjacentHTML('beforeend',`<img src="${esc(url)}" alt="" data-err="rm">`)})}
const hue=s=>{let h=0;for(const c of s)h=(h*31+c.charCodeAt(0))>>>0;return h%360};
function sleeve(r){const url=covers.get(r.id);// looked up once it's near the screen (see coverIO)
 return `<span class="art" data-rid="${r.id}"><span class="ph" style="--c:hsl(${hue(r.title)} 38% 42%)"></span>${url?`<img src="${esc(url)}" alt="" loading="lazy" data-err="rm">`:''}</span>`}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
// Covers are looked up only for sleeves on or near the screen, visible ones first.
const coverIO='IntersectionObserver' in window?new IntersectionObserver(es=>{for(const e of es)if(e.isIntersecting){coverIO.unobserve(e.target);const rid=+e.target.dataset.rid;if(rid&&RI.has(rid))wantCover(rid)}},{rootMargin:'300px 300px'}):null;
new MutationObserver(ms=>{for(const m of ms)for(const n of m.addedNodes){if(n.nodeType!==1)continue;
 for(const el of [...(n.matches('.art[data-rid]')?[n]:[]),...n.querySelectorAll('.art[data-rid]')]){if(el.querySelector('img'))continue;const rid=+el.dataset.rid;if(!rid||covers.has(rid))continue;coverIO?coverIO.observe(el):RI.has(rid)&&wantCover(rid)}}}).observe(document.body,{childList:true,subtree:true});
// A broken cover link falls back to the next one, then Deezer (window capture runs before shell.js drops the image).
const alts=new Map(),dzTried=new Set();
addEventListener('error',e=>{const im=e.target,art=im instanceof HTMLImageElement&&im.closest('.art[data-rid]');if(!art)return;
 const rid=+art.dataset.rid,next=(alts.get(rid)||[]).shift();if(next)return setTimeout(()=>setCover(rid,next));
 if(dzTried.has(rid)||!RI.has(rid))return;covers.delete(rid);pending.add(rid);dzQ.unshift(rid);pumpDZ()},true);
const fold=s=>String(s||'').normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase().replace(/[^a-z0-9 ]+/g,' ').replace(/\s+/g,' ').trim();
function sameTitle(a,b){a=fold(a);b=fold(b);if(!a||!b)return false;if(a===b||a.includes(b)||b.includes(a))return true;
 const x=new Set(a.split(' ')),y=new Set(b.split(' '));return [...x].filter(w=>y.has(w)).length/new Set([...x,...y]).size>=0.6}
const sameArtist=(n,other)=>{const o=new Set(fold(other).split(' '));return fold(n).split(' ').some(w=>w.length>2&&o.has(w))};
const pending=new Set(),mbQ=[],dzQ=[];let mbT=0,mbBusy=false,mbLast=0,dzBusy=0;
function wantCover(rid){if(covers.has(rid)||pending.has(rid))return;pending.add(rid);mbQ.unshift(rid);clearTimeout(mbT);mbT=setTimeout(pumpMB,200)}
async function pumpMB(){if(mbBusy)return;mbBusy=true;
 while(mbQ.length){const batch=mbQ.splice(0,45);const wait=mbLast+1100-Date.now();if(wait>0)await sleep(wait);mbLast=Date.now();
  const res=batch.flatMap(rid=>{const m=RI.get(rid).master;return [`https://www.discogs.com/release/${rid}`].concat(m?[`https://www.discogs.com/master/${m}`]:[])});
  const url='https://musicbrainz.org/ws/2/url?'+res.map(r=>'resource='+encodeURIComponent(r)).join('&')+'&inc=release-rels+release-group-rels&fmt=json';
  const found=new Map();
  for(let tries=0;tries<3;tries++){try{const r=await fetch(url);if(r.status===503||r.status===429){await sleep(2000*(tries+1));continue}
    if(r.ok){const data=await r.json();for(const u of data.urls||(data.resource?[data]:[])){const rel=(u.relations||[]).find(x=>x.release_group||x['release-group']||x.release);if(!rel)continue;
      const g=rel.release_group||rel['release-group'];found.set(u.resource,g?`https://coverartarchive.org/release-group/${g.id}/front-250`:`https://coverartarchive.org/release/${rel.release.id}/front-250`)}}
    break}catch{await sleep(2000)}}
  for(const rid of batch){const r=RI.get(rid);tryArt(rid,[found.get(`https://www.discogs.com/master/${r.master}`),found.get(`https://www.discogs.com/release/${rid}`)].filter(Boolean))}}
 mbBusy=false}
async function tryArt(rid,urls){if(urls.length){pending.delete(rid);alts.set(rid,urls.slice(1));return setCover(rid,urls[0])}dzQ.push(rid);pumpDZ()}
let jsonpN=0;
const jsonp=url=>new Promise(res=>{const cb=`__jhgz${++jsonpN}`,el=document.createElement('script');const done=v=>{delete window[cb];el.remove();clearTimeout(t);res(v)};
 const t=setTimeout(()=>done(null),8000);window[cb]=done;el.onerror=()=>done(null);el.src=`${url}&output=jsonp&callback=${cb}`;document.head.appendChild(el)});
async function pumpDZ(){if(dzBusy>=3)return;dzBusy++;// up to three Deezer lookups at a time
 while(dzQ.length){const rid=dzQ.shift(),r=RI.get(rid);dzTried.add(rid);const q=listenQ(r);
  const res=await jsonp(`https://api.deezer.com/search/album?limit=8&q=${encodeURIComponent(q)}`);
  const hit=((res&&res.data)||[]).find(h=>sameTitle(h.title,r.title)&&sameArtist(r.artist,h.artist&&h.artist.name));
  pending.delete(rid);if(hit&&hit.cover_medium)setCover(rid,hit.cover_medium);else if(res)setCover(rid,'');await sleep(150)}
 dzBusy--}
async function pickRec(id){const all=await loadCrates(),secs=groupSecs(focus,all);recSel=recSel===id?'':id;recHL=null;
 if(recSel){const [sk,rid]=id.split('|');for(const sec of secs)if(String(sec.k??sec.i)===sk){const r=sec.rows.find(r=>String(r[6])===rid);if(r)recHL=new Set(r[4])}}
 paint();const st=card.scrollTop,min=card.classList.contains('min');renderCrate(focus,secs);card.classList.toggle('min',min);card.scrollTop=st}
const pP=i=>proj(P[i*3],P[i*3+1]*HS,P[i*3+2]);const wP=(i,hs=HS)=>new THREE.Vector3(P[i*3],P[i*3+1]*hs,P[i*3+2]);const cP=(c,hs=HS)=>new THREE.Vector3(c.x,c.h*hs,c.y);
function tap(x,y){
 for(const [b,k] of LBOX)if(x>=b[0]&&x<=b[2]&&y>=b[1]&&y<=b[3]){pick(-1);setHash(k);return}
 let best=-1,bd=625;for(let i=0;i<N;i++){const s=pP(i);if(!s)continue;const d=(s[0]-x)**2+(s[1]-y)**2;if(d<bd){bd=d;best=i}}
 if(best>=0){const n=D.nodes[best],L=focus?focus.split('.').length:0,parts=n[2].split('.');
  // far out, a tap means "that group": fly into the child of the current focus that holds the star.
  // once its star system fills a good part of the screen, a tap picks the star itself.
  const sys=CL.get(n[2]),p=cP(sys),px=sys.r*H/Math.max(1,cam.position.distanceTo(p));
  if(px<W*0.22&&parts.length>L){pick(-1);setHash(parts.slice(0,L+1).join('.'));return}
  pick(best,false);return}pick(-1)}
// URL: ?c=<group> for a group, ?p=<Name-Slug>.<id> for a player's constellation
// (old #c-... links still work). Moving into a group adds a history step.
function writeURL(push){const u=new URL(location.href);u.hash='';u.search='';
 if(sel>=0){const n=D.nodes[sel];u.searchParams.set('p',slug(n[1])+'.'+n[0])}else if(focus)u.searchParams.set('c',focus);
 if(u.href!==location.href)history[push?'pushState':'replaceState'](null,'',u)}
function setHash(k){if(sel>=0)pick(-1,true);goCluster(k);writeURL(true)}
let IDX=null;
function route(first){const sp=new URLSearchParams(location.search),h=location.hash.slice(1);
 let k=sp.get('c')||(h.startsWith('c-')?h.slice(2).replace(/-/g,'.'):'');
 const p=sp.get('p');if(p){if(!IDX)IDX=new Map(D.nodes.map((n,i)=>[n[0],i]));const i=IDX.get(+p.split('.').pop());
  if(i!==undefined&&i!==VN){if(focus!==D.nodes[i][2]||first)goCluster(D.nodes[i][2],first);pick(i,true);return}
  const pid=+p.split('.').pop();if(pid){if(first)goCluster('',true);goVisitor(pid,true);return}}
 if(sel>=0)pick(-1,true);goCluster(CL.has(k)?k:'',first)}
const circ=(x,y,z,r,col,op)=>{const g=new THREE.BufferGeometry().setFromPoints([...Array(97)].map((_,i)=>new THREE.Vector3(x+r*Math.cos(i/96*6.283),y,z+r*Math.sin(i/96*6.283))));const l=new THREE.Line(g,new THREE.LineBasicMaterial({color:col,transparent:true,opacity:0,depthWrite:false}));l.userData.op=op;return l};
let DEC=[];
function buildRings(){for(const o of [...rings.children]){o.geometry.dispose();rings.remove(o)}
 const f=CL.get(focus),ks=KIDS.get(focus)||[];
 for(const c of ks)rings.add(circ(c.x,c.h,c.y,c.r,0xcbbfae,focus?0.22:0.16));
 // a faint time cylinder around the focus, one ring per decade it spans
 DEC=[];const lo=Math.floor((focus?f.h0:YH(1920))/65)*65;
 for(let y=1920;y<=2020;y+=10){const h=YH(y);if(h<f.h0-6||h>f.h1+6)continue;rings.add(circ(f.x,h,f.y,f.r*1.04,0x6b5f50,0.16));DEC.push([y,h])}}
function goCluster(k,first){focus=k;recHL=null;recSel='';header();paint();buildRings();if(sel<0)showCrate(k);const c=CL.get(k),hs=hsFor(k);
 if(first)orbit.phi=0.75;
 // fit the group's outline into the screen space the header and card leave free
 const p0=k?cP(c,hs):new THREE.Vector3(0,c.h*hs,0),f=fitView(p0,ringPts(k?c:{...c,x:0,y:0},hs,k?1:0.95));const d=Math.max(90,f.d);
 if(first){HS=hs;orbit.target.copy(f.c);orbit.dist=d}else flyTo(f.c,d,1400,hs)}
function header(){const c=CL.get(focus);const chain=[];let k=focus;while(k){chain.unshift(k);k=parentKey(k)}
 crumbs.innerHTML=focus?['',...chain].map(k=>`<li><button data-k="${k}">${esc(k?CL.get(k).n:'All jazz')}</button></li>`).join(''):'';crumbs.scrollLeft=crumbs.scrollWidth;
 if(!focus){h1.textContent='The jazz universe';sub.textContent=D.headline+' ';const a=document.createElement('a');a.href='#';a.className='how';a.textContent='Fly to a random star';a.addEventListener('click',e=>{e.preventDefault();randomStar()});sub.append(a);return}
 h1.textContent=c.n;const ks=KIDS.get(focus)||[];
 sub.textContent=`${c.size.toLocaleString()} players${c.yr&&c.yr[0]?`, mostly starting ${c.yr[0]}–${c.yr[1]}`:''}. ${ks.length?`${ks.length} ${['clusters','systems','systems'][c.l]||'groups'} inside. Tap one to fly in.`:'Tap a star for its constellation.'}`}
// "Fly to a random star": a leader from the Jazz Critics Poll (NPR) crate, the home page's
// default crate. Leaders on the map open in place; anyone else opens as a visiting star,
// and one who can't be placed is skipped for another pick.
let POLL=null;
async function randomStar(){if(!POLL)POLL=fetch('data/seeds/jazzpoll.json').then(r=>r.json()).then(sd=>[...new Set(sd.albums.map(a=>a[1]).filter(Boolean))]).catch(()=>[]);
 const pool=(await POLL).slice();if(!IDX)IDX=new Map(D.nodes.map((n,i)=>[n[0],i]));
 while(pool.length){const pid=pool.splice(Math.floor(Math.random()*pool.length),1)[0],i=IDX.get(pid);
  if(i!==undefined&&i!==VN){goPlayer(i);return}
  const v=await loadVisitor(pid);if(v&&v.cons){goVisitor(pid);return}}}
function goPlayer(i){const n=D.nodes[i];if(focus!==n[2])goCluster(n[2]);pick(i)}
function norm(s){return s.normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase()}
// Search: the 25,000 on the map first, then anyone else on record (from the per-player name index),
// who open as visiting stars.
// A few stars on the map are a player's own band ("The Bill Evans Trio") next to the player; search shows the player only.
const BANDRE=/^(?:the\s+)?(.*?)(?:'s)?\s*(?:&|and|with)?\s*(?:his|her|the)?\s*(?:new\s+|original\s+|modern\s+|all[- ]star\s+)?(quintet|quartet|trio|sextet|septet|octet|nonet|tentet|all[- ]?stars|orchestra|big band|band|group|ensemble|combo|jazz messengers|messengers|orch\.?)$/i;
let NAMES=null;const bare=s=>s.replace(/\s*\(.*\)$/,'').trim().toLowerCase();
const isBand=i=>{if(!NAMES)NAMES=new Set(D.nodes.map(n=>bare(n[1])));const m=BANDRE.exec(bare(D.nodes[i][1]));return !!(m&&m[1]&&NAMES.has(m[1].trim()))};
let SQ=0;const BK=new Map();const nw=s=>norm(s).replace(/[^a-z0-9 ]+/g,' ').replace(/\s+/g,' ').trim();
async function search(){const vv=norm(q.value.trim()),my=++SQ;if(vv.length<2){hits.innerHTML='';return}
 const words=nw(vv).split(' ').filter(w=>w.length>=1);const hit=s=>{const t=nw(s).split(' ');return words.every(w=>t.some(x=>x.startsWith(w)))};
 const m=[];for(const i of byPr){if(!isBand(i)&&hit(D.nodes[i][1])){m.push(i);if(m.length>=8)break}}
 const li=m.map(i=>{const n=D.nodes[i],sc=CL.get(n[2].split('.').slice(0,2).join('.'))?.n||'';return `<li><button data-i="${i}">${esc(n[1])}<small>${sc&&!n[1].includes(sc)?esc(sc):''}</small></button></li>`});
 hits.innerHTML=li.join('')||'<li style="padding:10px 12px;color:var(--ink2)">Searching everyone on record…</li>';
 if(m.length>=8||!words[0]||words[0].length<2)return;
 const k=words[0].slice(0,2);if(!BK.has(k))BK.set(k,dumpJSON(`s/${k}.json`).catch(()=>[]));const b=await BK.get(k);if(my!==SQ)return;
 if(!IDX)IDX=new Map(D.nodes.map((n,i)=>[n[0],i]));
 const more=b.filter(([pid,nm])=>!IDX.has(pid)&&hit(nm)).slice(0,8-m.length).map(([pid,nm,c])=>`<li><button data-v="${pid}" data-n="${esc(nm)}">${esc(nm.replace(/\s*\(\d+\)$/,''))}<small>visiting · ${c} records</small></button></li>`);
 hits.innerHTML=li.concat(more).join('')+`<li><a class="to-rec" href="index.html?q=${encodeURIComponent(q.value.trim())}">${li.length+more.length?'Or look':'No player by that name. Look'} for albums called “${esc(q.value.trim())}” in Records</a></li>`}
// A player from outside the 25,000: read their records from the per-player files, place them
// beside the bandmates they share most records with, and build their constellation the same way
// con.py does for everyone on the map.
async function loadVisitor(pid){let sh;try{sh=await dumpJSON(`p/${pid%8192}.json`)}catch(e){return null}const rids=sh.players[pid];if(!rids)return null;
 const nm=p=>((sh.names[p]||['?'])[0]).replace(/\s*\(\d+\)$/,'');if(!IDX)IDX=new Map(D.nodes.map((n,i)=>[n[0],i]));
 const ties=new Map(),mates=new Set(),recs=[],years=[];
 for(const rid of rids){const r=sh.records[rid];if(!r)continue;const [title,yr,pop,,lu,master]=r;if(yr)years.push(yr);
  for(const m of lu)if(m[0]!==pid)mates.add(m[0]);
  const ins=[...new Set(lu.map(m=>IDX.get(m[0])).filter(i=>i!==undefined&&i!==VN))];for(const i of ins)ties.set(i,(ties.get(i)||0)+1);
  const ld=lu.find(m=>m[1]===1);recs.push({title,yr,pop,rid:+rid,master,ins,leader:ld?nm(ld[0]):''})}
 const v={pid,name:nm(pid),n:rids.length,deg:mates.size};if(!ties.size)return v;
 const k3=i=>D.nodes[i][2].split('.').slice(0,3).join('.');const by=new Map();
 for(const [i,c] of ties){const k=k3(i);if(!by.has(k))by.set(k,{k,w:0,mates:[]});const b=by.get(k);b.w+=c;b.mates.push([i,c])}
 for(const b of by.values()){b.recs=recs.map(r=>{const c=r.ins.filter(i=>k3(i)===b.k).length;return c?[r.title.slice(0,80),r.yr||0,r.leader,r.pop,c,r.rid,r.master||0]:null}).filter(Boolean);b.n=b.recs.length;b.mates.sort((a,c)=>c[1]-a[1])}
 const list=[...by.values()].sort((a,b)=>b.n-a.n||b.w-a.w);let top=list.slice(0,6).filter(b=>b.n>=2);if(!top.length)top=list.slice(0,1);
 v.cons=top.map(b=>[b.k,b.n,b.mates[0][0],b.recs.sort((a,c)=>c[4]*Math.log(2+c[3])-a[4]*Math.log(2+a[3])).slice(0,8).sort((a,c)=>a[3]-c[3])]);
 const home=list[0],lw=new Map();let x=0,z=0,w=0;for(const [i,c] of home.mates){x+=P[i*3]*c;z+=P[i*3+2]*c;w+=c;const l=D.nodes[i][2];lw.set(l,(lw.get(l)||0)+c)}
 const leaf=[...lw].sort((a,b)=>b[1]-a[1])[0][0],lc=CL.get(leaf),a=(pid%360)*Math.PI/180,off=(lc?lc.r:20)*0.35;
 years.sort((a,b)=>a-b);Object.assign(v,{leaf,x:x/w+off*Math.cos(a),z:z/w+off*Math.sin(a),yr:years.length?years[Math.floor(years.length*0.1)]:0});return v}
async function goVisitor(pid,noUrl){const v=await loadVisitor(pid);
 if(!v||!v.cons){card.dataset.mode='note';card.innerHTML=`${ctl}<h2>${esc(v?v.name:'Not found')}</h2><div class="more"><p class="meta">${v?`${esc(v.name)} has no records with anyone among the 25,000 on this map, so there's nowhere to place them.`:'No one on record with that id.'}</p></div>`;card.classList.remove('min');card.hidden=false;return}
 VIS=v;D.nodes[VN]=[pid,v.name,v.leaf,1,v.yr,v.deg,0,0,[],v.x,v.z,0,[],[]];
 const lm=CL.get(v.leaf);P[VN*3]=v.x;P[VN*3+1]=v.yr?YH(v.yr):lm.h;P[VN*3+2]=v.z;geo.getAttribute('position').needsUpdate=true;
 geo.getAttribute('size').array[VN]=5;geo.getAttribute('size').needsUpdate=true;
 if(focus!==v.leaf)goCluster(v.leaf);pick(VN,noUrl)}
const sceneCol=k=>D.worlds[+k.split('.')[0]].c;
// How close to home a player's bandmates are: their own inner system, the rest
// of their outer system, cluster and galaxy, then other galaxies (n[12], n[13]).
function homeBar(n,part){const lv=n[12];if(!lv)return part==='list'?'':bar(n);const tot=lv.reduce((a,b)=>a+b,0);if(!tot)return '';
 const ks=n[2].split('.'),keys=[ks.slice(0,4),ks.slice(0,3),ks.slice(0,2),ks.slice(0,1)].map(a=>a.join('.'));
 const base=sceneCol(n[2]),shade=[1,0.68,0.42,0.22,0];
 const nm=j=>{if(j===4)return 'Other galaxies';const k=keys[j];if(j===0&&ks.length<4)return null;const c=CL.get(k);return c?(j?'Rest of ':'')+c.n:null};
 const rows=lv.map((v,j)=>({v,j,lab:nm(j)})).filter(r=>r.lab&&r.v);
 const col=j=>j===4?'#6b5f50':`color-mix(in srgb, ${base} ${Math.round(shade[j]*100)}%, #2a241e)`;
 const others=(n[13]||[]).map(([g,c])=>D.worlds[g].n).slice(0,3).join(', ');
 const b=`<div class="bar home">${rows.map(r=>`<i style="width:${100*r.v/tot}%;background:${col(r.j)}"></i>`).join('')}</div>`;
 if(part==='bar')return b;const l=`<ul class="homes">${rows.map(r=>`<li><i style="background:${col(r.j)}"></i>${esc(r.lab)}${r.j===4&&others?` <small>(${esc(others)})</small>`:''}<b>${Math.round(100*r.v/tot)}%</b></li>`).join('')}</ul>`;return part==='list'?l:b+l}
function bar(n){return `<div class="bar">${n[8].map(m=>`<i style="width:${100*m[1]/n[7]}%;background:${sceneCol(m[0])}"></i>`).join('')}</div>`}
function slug(s){return s.normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/\s*\(.*\)$/,'').replace(/[^A-Za-z0-9]+/g,'-').replace(/^-|-$/g,'')}
function pickFew(rows){if(!rows||!rows.length)return [];const n=rows.length,c=Math.round(KB*(n-1));let a=Math.max(0,Math.min(n-3,c-1));return rows.slice(a,a+3).reverse()}
const recLi=r=>{const x=asRec(r[0],r[1],r[2],r[5],r[6]);return `<li class="row">${sleeve(x)}<span class="t"><i>${esc(r[0])}</i><small>${esc(r[2])}${r[1]?' · '+r[1]:''}</small></span>${spBtn(x)}</li>`};
async function pick(i,noUrl){const was=sel;sel=i;hl=new Set();SCN=new Set();CONS=[];CCOL=new Map();CTX=[];
 if(i<0){lines.geometry.setFromPoints([]);if(was>=0){buildRings()}if(was>=0&&!noUrl)writeURL(false);if(card.dataset.mode!=='crate'){card.hidden=true;document.body.classList.remove('open')}paint();if(card.dataset.mode!=='crate')showCrate(focus);return}
 if(!noUrl)writeURL(true);
 const n=D.nodes[i];hl.add(i);lines.geometry.setFromPoints([]);paint();
 const chain=[];let k=n[2];while(k){chain.unshift(k);k=parentKey(k)}
 const vis=i===VN,meta=[n[4]?`on record since the ${Math.floor(n[4]/10)*10}s`:'',`${n[5].toLocaleString()} bandmates`].filter(Boolean).join(' · ');
 const nm=n[1].replace(/ \(.*\)$/,'');
 const render=cons=>{
  const rows=cons?cons.map(([ck,nr,pi,rr])=>{const c=CL.get(ck);return `<li class="cs" style="--c:${CCOL.get(ck)||sceneCol(ck)}"><div><span class="sc"><button class="go" data-k="${ck}">${esc(c?c.n:ck)}</button></span> <span class="pc">${nr} record${nr>1?'s':''}</span>
   <span class="on">${[ck.split('.').slice(0,1),ck.split('.').slice(0,2)].map(a=>a.join('.')).map(k=>`<button class="go" data-k="${k}">${esc(CL.get(k).n)}</button>`).join(' › ')}</span></div><ol class="recs">${pickFew(rr).map(recLi).join('')}</ol></li>`}).join('')||'<li><small class="meta">No linked clusters in this pass</small></li>':'<li>Loading…</li>';
  card.innerHTML=`${ctl}<h2>${esc(n[1])}</h2><div class="peek"><p class="meta" style="margin:0 0 2px">${vis?'Visiting · ':''}${chain.map(k=>esc(CL.get(k).n)).slice(1).join(' › ')}</p></div>
  <div class="more"><p class="meta">${esc(meta)}</p>${vis?`<p class="meta">A visiting star: not among the 25,000 most connected players, so placed beside their bandmates in ${esc(CL.get(n[2].split('.').slice(0,3).join('.')).n)}.</p>`:''}<p class="meta">${vis?`Where ${esc(nm)} recorded, and what they made there.`:`Where ${esc(nm)} reached beyond their own scene, and what they made there.`}</p>
  <label class="kb"><span>Deep cuts</span><input type="range" min="0" max="1" step="0.01" value="${KB}" id="kb" aria-label="Deep cuts to Ken Burns"><span>Ken Burns</span></label>
  <ol class="mix con">${rows}</ol></div>`;
  const kb=card.querySelector('#kb');kb.addEventListener('input',()=>{KB=+kb.value;store.set('jh:depth',KB);const st=card.scrollTop,min=card.classList.contains('min');render(cons);card.classList.toggle('min',min);card.scrollTop=st;card.querySelector('#kb').focus()})};
 card.dataset.mode='player';render(null);card.classList.toggle('min',W<700);card.hidden=false;document.body.classList.add('open');card.scrollTop=0;
 const cons=(i===VN?VIS.cons:await conOf(i)).filter(c=>CL.has(c[0]));if(sel!==i)return;
 CONS=cons;cons.forEach((c,j)=>{SCN.add(c[0]);hl.add(c[2]);CCOL.set(c[0],PAL[j%PAL.length])});SCN.add(n[2].split('.').slice(0,3).join('.'));
 // lines from the player to their main bandmate in each linked cluster, and a ring round each cluster
 const seg=[];for(const c of cons)seg.push(new THREE.Vector3(P[i*3],P[i*3+1],P[i*3+2]),new THREE.Vector3(P[c[2]*3],P[c[2]*3+1],P[c[2]*3+2]));
 lines.geometry.dispose();lines.geometry=new THREE.BufferGeometry().setFromPoints(seg);
 for(const o of [...rings.children]){o.geometry.dispose();rings.remove(o)}DEC=[];
 for(const c of cons){const cl=CL.get(c[0]);rings.add(circ(cl.x,cl.h,cl.y,cl.r,new THREE.Color(CCOL.get(c[0])).getHex(),0.55))}
 // context: the clusters and galaxies those systems (and the player) sit in
 {const ks=new Set();for(const k of [n[2],...cons.map(c=>c[0])]){const p=k.split('.');ks.add(p[0]);if(p.length>1)ks.add(p.slice(0,2).join('.'))}
  CTX=[...ks].map(k=>CL.get(k)).filter(Boolean);
  for(const c of CTX)rings.add(circ(c.x,c.h,c.y,c.r*(c.l?1:1.02),c.l?0xcbbfae:new THREE.Color(D.worlds[+c.k].c).getHex(),c.l?0.3:0.35))}
 paint();
 // frame the player and the linked clusters, keeping the current angle
 // (the outlines around them can run off screen: the constellation is what's framed)
 {const hs=fly?fly.e.hs:HS,pts=[wP(i,hs),...cons.map(c=>wP(c[2],hs))];const lo=pts[0].clone(),hi=pts[0].clone();
  for(const c of cons){const cl=CL.get(c[0]);const p=cP(cl,hs);lo.min(p.clone().addScalar(-cl.r*0.6));hi.max(p.clone().addScalar(cl.r*0.6))}
  for(const p of pts){lo.min(p);hi.max(p)}const ctr=lo.clone().add(hi).multiplyScalar(0.5);FCTR=ctr;
  for(const c of cons){const cl=CL.get(c[0]),p=cP(cl,hs),e=cl.r*0.6;for(const [dx,dz] of [[e,0],[-e,0],[0,e],[0,-e]])pts.push(p.clone().add(new THREE.Vector3(dx,0,dz)))}
  const f=bestTurn(ctr,pts);FCTR=f.c;flyTo(f.c,f.d,1400,undefined,f.th)}
 const min=card.classList.contains('min');render(cons);card.classList.toggle('min',min)}

let last=performance.now();
function loop(now){requestAnimationFrame(loop);const dt=Math.min(50,now-last);last=now;
 if(fly){const e=Math.min(1,(now-fly.t0)/(fly.dur||1)),k=e<0.5?4*e*e*e:1-Math.pow(-2*e+2,3)/2;const s=fly.s,f=fly.e;
  orbit.target.set(s.x+(f.x-s.x)*k,s.y+(f.y-s.y)*k,s.z+(f.z-s.z)*k);orbit.dist=Math.exp(Math.log(s.d)+(Math.log(f.d)-Math.log(s.d))*k);orbit.phi=s.ph+(f.ph-s.ph)*k;HS=s.hs+(f.hs-s.hs)*k;orbit.theta=s.th+(f.th-s.th)*k;if(e>=1)fly=null}
 else if(!focus&&sel<0&&!RM)orbit.theta+=dt*0.00003;
 fadeStep();{const want=W>700&&!card.hidden?(card.offsetWidth+16)/2:0;const v=vis();VTOP=v.top;const wy=(v.bot-v.top)/2;let ch=false;if(Math.abs(want-VX)>0.5){VX+=(want-VX)*0.12;ch=true}if(Math.abs(wy-VY)>0.5){VY+=(wy-VY)*0.12;ch=true}if(ch)applyOffset()}G.scale.y=HS;mat.uniforms.uC.value.copy(orbit.target);mat.uniforms.uR.value=Math.max(60,orbit.dist*0.62);placeCam();renderer.render(scene,cam);labels()}
function labels(){oc.clearRect(0,0,W,H);LBOX=[];const boxes=[];oc.textBaseline='middle';oc.textAlign='center';
 const put=(x,y,txt,font,fill,k,al)=>{oc.font=font;const w=oc.measureText(txt).width,h=parseInt(font.match(/(\d+)px/)[1]);x=Math.max(w/2+4,Math.min(W-w/2-4,x));const b=[x-w/2-4,y-h/2-3,x+w/2+4,y+h/2+3];
  if(b[2]<0||b[0]>W||b[3]<0||b[1]>H)return;if(boxes.some(o=>o[0]<b[2]&&b[0]<o[2]&&o[1]<b[3]&&b[1]<o[3]))return;boxes.push(b);if(k!==undefined)LBOX.push([b,k]);
  oc.globalAlpha=al||1;oc.lineWidth=4;oc.strokeStyle='rgba(7,6,10,0.85)';oc.strokeText(txt,x,y);oc.fillStyle=fill;oc.fillText(txt,x,y);oc.globalAlpha=1};
 const putAny=(x,ys,txt,font,fill,k,al)=>{for(const y of ys){const n=boxes.length;put(x,y,txt,font,fill,k,al);if(boxes.length>n)return}};
 const camd=cam.position.distanceTo(orbit.target);
 // selected player and partners first
 if(sel>=0){const s=pP(sel);if(s)put(s[0],s[1]-16,D.nodes[sel][1],'800 19px Inter,sans-serif','#fff')}
 if(sel<0&&recHL){for(const i of [...recHL].sort((a,b)=>D.nodes[b][3]-D.nodes[a][3])){const s=pP(i);if(s)put(s[0],s[1]-12,D.nodes[i][1],'600 13px Inter,sans-serif','#fff')}}
 if(sel>=0){for(const c of CONS){const s=pP(c[2]);if(s)putAny(s[0],[s[1]+12,s[1]-14,s[1]+30,s[1]-32],CL.get(c[0]).n,'700 14px "Archivo Narrow",Inter,sans-serif',CCOL.get(c[0]),c[0])}
  if(W>700)for(const c of CTX){const p=cP(c),f=FCTR||orbit.target,dx=f.x-p.x,dz=f.z-p.z,dl=Math.hypot(dx,dz)||1,rr=c.r*(c.l?1:1.02),t=proj(p.x+dx/dl*rr,p.y,p.z+dz/dl*rr);if(t)putAny(t[0],[t[1]-8,t[1]+12,t[1]-26],c.n,'500 11px Inter,sans-serif',c.l?'#cbbfae':D.worlds[+c.k].c,c.k,0.6)}}
 // decade ring labels
 {const f=CL.get(focus);const ang=orbit.theta+Math.PI/2;for(const [y,h] of DEC){if(!focus&&y%20)continue;const s=proj(f.x+f.r*1.06*Math.sin(ang),h*HS,f.y+f.r*1.06*Math.cos(ang));if(s)put(s[0],s[1],y+'s','600 11px Inter,sans-serif','rgba(168,159,146,0.75)')}}
 // cluster names: the level that fits the view
 const L=focus?focus.split('.').length:0;
 const cands=sel>=0?[]:D.clusters.filter(c=>c.l>=L&&c.l<=L+1&&under(c.k,focus)&&c.k!==focus).map(c=>{const p=cP(c);const s=proj(p.x,p.y,p.z);if(!s)return null;const dd=cam.position.distanceTo(p);return {c,s,px:c.ext*H/dd}}).filter(o=>o&&o.px>(o.c.l===L?16:(L===0?1e9:110))).sort((a,b)=>b.c.size-a.c.size);
 for(const {c,s,px} of cands){const fs=Math.round(Math.max(11,Math.min(W<700?16:22,px/6)));const col=c.l===0?D.worlds[c.k|0].c:'#f3ecdf';put(s[0],s[1],c.n,`700 ${fs}px "Archivo Narrow",Inter,sans-serif`,col,c.k)}
 // player names once close enough
 if(sel<0&&!recHL&&camd<900){let shown=0;oc.textAlign='left';for(const i of byPr){if(shown>=40)break;if(focus&&!under(D.nodes[i][2],focus))continue;const d=cam.position.distanceToSquared(v.set(P[i*3],P[i*3+1]*HS,P[i*3+2]));if(d>(camd*1.2)**2)continue;
  const s=pP(i);if(!s)continue;shown++;oc.textAlign='left';const x=s[0]+6;oc.font='12px Inter,sans-serif';const w=oc.measureText(D.nodes[i][1]).width;const b=[x-2,s[1]-8,x+w+2,s[1]+8];
  if(b[2]<0||b[0]>W||b[3]<0||b[1]>H||boxes.some(o=>o[0]<b[2]&&b[0]<o[2]&&o[1]<b[3]&&b[1]<o[3]))continue;boxes.push(b);oc.lineWidth=3;oc.strokeStyle='rgba(7,6,10,0.85)';oc.strokeText(D.nodes[i][1],x,s[1]);oc.fillStyle=sel>=0?'#a89f92':'#e9e0d0';oc.fillText(D.nodes[i][1],x,s[1])}}
}

})();
