const d3=require(__dirname+'/../../assets/vendor/d3.v7.min.js');const fs=require('fs');
const D=JSON.parse(fs.readFileSync('deep/raw.json'));
const CL=new Map(D.clusters.map(c=>[c.k,c]));const kids=new Map();
for(const c of D.clusters){const p=c.k.includes('.')?c.k.slice(0,c.k.lastIndexOf('.')):'';if(!kids.has(p))kids.set(p,[]);kids.get(p).push(c)}
const members=new Map();D.nodes.forEach((n,i)=>{if(!members.has(n[2]))members.set(n[2],[]);members.get(n[2]).push(i)});
const tie=new Map();for(const [a,b,w] of D.ties)tie.set(a+'|'+b,w);
const nbr=new Map();for(const [a,b,w] of D.links){(nbr.get(a)||nbr.set(a,[]).get(a)).push([b,w]);(nbr.get(b)||nbr.set(b,[]).get(b)).push([a,w])}
const pos=new Array(D.nodes.length);
let rnd=d3.randomLcg(7);
function fitScale(items,R){const cx=d3.mean(items,o=>o.x),cy=d3.mean(items,o=>o.y);const enc=d3.max(items,o=>Math.hypot(o.x-cx,o.y-cy)+o.r)||1;return [cx,cy,R*0.94/enc]}
function pack(k,X,Y,R){
 const ch=kids.get(k)||[];
 if(ch.length){
  const tot=d3.sum(ch,c=>c.size);const items=ch.map((c,i)=>{const a=i*2.4,rr=R*0.5*Math.sqrt(i/ch.length);return {c,r:R*Math.sqrt(0.55*c.size/tot),x:rr*Math.cos(a),y:rr*Math.sin(a)}});
  const ix=new Map(items.map((o,i)=>[o.c.k,i]));const ls=[];
  for(let i=0;i<items.length;i++)for(let j=i+1;j<items.length;j++){const a=items[i].c.k,b=items[j].c.k;const w=tie.get(a<b?a+'|'+b:b+'|'+a);if(w)ls.push({source:i,target:j,w:w/Math.sqrt(items[i].c.size*items[j].c.size)})}
  const mw=d3.max(ls,l=>l.w)||1;
  d3.forceSimulation(items).randomSource(rnd).force('l',d3.forceLink(ls).distance(l=>l.source.r+l.target.r).strength(l=>0.5*l.w/mw))
   .force('col',d3.forceCollide(o=>o.r*1.04+R*0.01).iterations(3)).force('x',d3.forceX(0).strength(0.06)).force('y',d3.forceY(0).strength(0.06)).stop().tick(300);
  const [cx,cy,f]=fitScale(items,R);
  for(const o of items){const c=o.c;c.x=X+(o.x-cx)*f;c.y=Y+(o.y-cy)*f;c.r=o.r*f;pack(c.k,c.x,c.y,c.r)}
 }
 const mem=members.get(k);if(!mem||!mem.length)return;
 const n=mem.length,base=R/Math.sqrt(n)*0.42;const set=new Set(mem);
 const items=mem.map((i,j)=>{const a=j*2.4,rr=R*0.8*Math.sqrt(j/n);return {i,r:base*(0.6+0.8*Math.min(1,Math.sqrt(D.nodes[i][3])/12)),x:rr*Math.cos(a),y:rr*Math.sin(a)}});
 const ix=new Map(items.map((o,j)=>[o.i,j]));const ls=[];
 for(const o of items)for(const [b,w] of (nbr.get(o.i)||[]))if(set.has(b)&&o.i<b)ls.push({source:ix.get(o.i),target:ix.get(b),w});
 d3.forceSimulation(items).randomSource(rnd).force('l',d3.forceLink(ls).distance(base*3).strength(0.08)).force('q',d3.forceManyBody().strength(-base*base*0.6).distanceMax(base*12))
  .force('col',d3.forceCollide(o=>o.r*1.3)).force('x',d3.forceX(0).strength(0.05)).force('y',d3.forceY(0).strength(0.05)).stop().tick(n>300?200:300);
 const [cx,cy,f]=fitScale(items,R);
 for(const o of items)pos[o.i]=[+(X+(o.x-cx)*f).toFixed(2),+(Y+(o.y-cy)*f).toFixed(2),+(o.r*f).toFixed(3)];
}
pack('',0,0,1000);
D.clusters.forEach(c=>{c.x=+c.x.toFixed(2);c.y=+c.y.toFixed(2);c.r=+c.r.toFixed(2)});
D.nodes.forEach((n,i)=>n.push(...pos[i]));
delete D.ties;fs.writeFileSync('deep/core.json',JSON.stringify(D));console.log('ok',fs.statSync('deep/core.json').size,pos.filter(p=>!p).length);
