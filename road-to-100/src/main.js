// Road to 100: app logic. Ratings math, pay tables, charts, games, appointments and claims.
// VA rules and rates are data, not code: edit src/va-rules.json (see WATCHER.md).
import "./register-sw.js";
import { createBackend, USERNAME_RE, EMAIL_RE, PASSWORD_MIN, normUser, normEmail } from "./backend.js";
import { RULES_URL, CONTACT_EMAIL } from "./config.js";
import RULES_BUNDLED from "./va-rules.json";
import { basicPay, ratingPay, smcLevelPay } from "./pay.js";
import { validRules } from "./rules.js";
// A password reset link lands here with "type=recovery" in the address; note it before the sign-in library reads it.
const RECOVERY_LINK = /type=recovery/.test(location.hash);
const BE = createBackend();
(function(){

/* ---------- VA rules data (va-rules.json) ---------- */
function pickRules(){
  let best=RULES_BUNDLED;
  try{const c=JSON.parse(localStorage.getItem("road100rules"));if(validRules(c)&&c.updated>best.updated)best=c;}catch(e){}
  return best;
}
function applyRulesData(r){
  const c=JSON.parse(JSON.stringify(r));
  MILESTONES.splice(0,MILESTONES.length,...c.milestones.slice().sort((a,b)=>a.at-b.at));
  Object.keys(PAY).forEach(k=>delete PAY[k]);Object.assign(PAY,c.pay);
  COMP_STEPS.splice(0,COMP_STEPS.length,...c.compSteps);
  Object.assign(RULES,{asOf:c.asOf,summary:c.summary,routes:c.routes,updated:c.updated});
}
const RATINGS=[0,10,20,30,40,50,60,70,80,90,100];
const SERIES=8;
// VA disability compensation rates (veteran-rates page on VA.gov). Columns for 30%+:
// [alone, with spouse, with spouse + 1 child, with 1 child (no spouse), each additional child under 18, each dependent parent (up to 2), each child over 18 in a qualifying school program, spouse receiving Aid and Attendance]
// "Child" rows count children under 18 (or helpless). School children are never in those rows; their amount is always added on top.
// VA milestones, compensation rates, SMC rates, claim steps and the "rules current as of" line come from
// src/va-rules.json (bundled with the app) and are refreshed from the published copy on the web at launch.
// PAY.table columns for 30%+: [alone, with spouse, with spouse + 1 child, with 1 child (no spouse), each additional child under 18,
// each dependent parent (up to 2), each child over 18 in a qualifying school program, spouse receiving Aid and Attendance].
// "Child" rows count children under 18 (or helpless). School children are never in those rows; their amount is always added on top.
// SMC: "alone" = veteran with no dependents. Each SMC level is paid in place of the basic rate, and dependents add the same amounts as at 100%.
// SMC-K: per award, 1 to 3 awards; added to the basic rate (any rating, 0% included) and to the levels in withK.
// 38 U.S.C. 1114(k) caps: basic or SMC-S plus SMC-K can't exceed the SMC-L rate; SMC-L through N½ plus SMC-K can't exceed the SMC-O rate.
const MILESTONES=[],PAY={},COMP_STEPS=[],RULES={asOf:"",summary:"",routes:[],updated:""};
applyRulesData(pickRules());
const EXAMPLE=[
  {name:"PTSD",rating:50,bilat:false},
  {name:"Lower back strain",rating:20,bilat:false},
  {name:"Tinnitus",rating:10,bilat:false},
  {name:"Left knee",rating:10,bilat:true},
  {name:"Right knee",rating:10,bilat:true}
];
let uid=0;
let state={conds:EXAMPLE.map(c=>({...c,id:++uid})),view:"bar",isExample:true,paySpouse:false,payKids:0,payParents:0,paySchool:0,payAA:false,smcK:0,smcLevel:"",payTDIU:false};
try{const s=JSON.parse(localStorage.getItem("road100"));
  if(s&&Array.isArray(s.conds)){state.conds=s.conds.map(c=>({name:String(c.name||""),rating:+c.rating||0,bilat:!!c.bilat,id:++uid}));state.view=s.view||"bar";state.isExample=!!s.isExample;state.paySpouse=!!s.paySpouse;state.payKids=Math.min(6,Math.max(0,+s.payKids||0));state.payParents=Math.min(2,Math.max(0,+s.payParents||0));state.paySchool=Math.min(6,Math.max(0,+s.paySchool||0));state.payAA=!!s.payAA;state.payTDIU=!!s.payTDIU;state.smcK=Math.min(3,Math.max(0,+s.smcK||0));state.smcLevel=PAY.smc.alone[s.smcLevel]!=null?s.smcLevel:"";}}catch(e){}
function save(){try{localStorage.setItem("road100",JSON.stringify({conds:state.conds,view:state.view,isExample:state.isExample,paySpouse:state.paySpouse,payKids:state.payKids,payParents:state.payParents,paySchool:state.paySchool,payAA:state.payAA,smcK:state.smcK,smcLevel:state.smcLevel,payTDIU:state.payTDIU}))}catch(e){}}

const reduce=window.matchMedia&&matchMedia("(prefers-reduced-motion: reduce)").matches;
const $=id=>document.getElementById(id);
const r1=n=>(Math.round(n*10)/10).toFixed(1);
function roundVA(raw){const whole=Math.round(raw);return Math.min(100,Math.floor((whole+5)/10)*10);}
function esc(t){return String(t).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));}

// VA combined ratings (38 CFR 4.25) with bilateral factor (4.26)
function calc(conds){
  const valid=conds.filter(c=>c.rating>0);
  const bil=valid.filter(c=>c.bilat), solo=valid.filter(c=>!c.bilat);
  let items=solo.map(c=>({name:c.name||"Condition",rating:c.rating,ci:conds.indexOf(c)}));
  let bilInfo=null;
  if(bil.length>=2){
    let rem=100; bil.slice().sort((a,b)=>b.rating-a.rating).forEach(c=>rem-=rem*c.rating/100);
    const base=Math.round(100-rem), factor=base*0.1, val=Math.round((base+factor)*10)/10;
    bilInfo={base,factor,val,names:bil.map(c=>c.name||"Condition")};
    items.push({name:"Bilateral: "+bilInfo.names.join(" + "),rating:val,ci:conds.indexOf(bil[0]),bil:true});
  }else{bil.forEach(c=>items.push({name:c.name||"Condition",rating:c.rating,ci:conds.indexOf(c)}));}
  items.sort((a,b)=>b.rating-a.rating);
  let rem=100; const steps=[];
  items.forEach(it=>{const take=rem*it.rating/100;steps.push({...it,before:rem,take,after:rem-take,combined:100-(rem-take)});rem-=take;});
  const raw=100-rem;
  const anyHundred=items.some(i=>i.rating>=100);
  const final=anyHundred?100:roundVA(raw);
  return {steps,raw:anyHundred?100:raw,rem:anyHundred?0:rem,final,bilInfo};
}

/* ---------- animation ---------- */
let anim=null;
function animate(draw){
  if(anim)cancelAnimationFrame(anim);
  if(reduce){draw(1);return;}
  const t0=performance.now(),dur=1500;
  const tick=now=>{let p=Math.max(0,Math.min(1,(now-t0)/dur));p=1-Math.pow(1-p,3);draw(p);if(p<1)anim=requestAnimationFrame(tick);};
  anim=requestAnimationFrame(tick);
}
const color=i=>`var(--s${(i%SERIES)+1})`;
function svg(w,h){return `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Progress chart">`;}

/* ---------- charts ---------- */
function drawBar(res,p){
  const W=360,H=300,x0=60,top=20,bot=260,ph=bot-top;
  const y=v=>bot-ph*v/100;
  let s=svg(W,H);
  for(let v=0;v<=100;v+=20){s+=`<line x1="${x0-6}" x2="${W-20}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text class="lbl" x="${x0-10}" y="${y(v)+4}" text-anchor="end">${v}%</text>`;}
  let acc=0;const bw=90,bx1=x0+30;
  s+=`<defs><clipPath id="b1"><rect x="${bx1}" y="${top}" width="${bw}" height="${ph}" rx="14"/></clipPath><clipPath id="b2"><rect x="${bx1+bw+50}" y="${top}" width="${bw}" height="${ph}" rx="14"/></clipPath></defs>`;
  s+=`<g clip-path="url(#b1)"><rect x="${bx1}" y="${top}" width="${bw}" height="${ph}" fill="var(--empty)"/>`;
  res.steps.forEach(st=>{const h=ph*st.take/100*p;const yy=bot-ph*acc/100*p-h;s+=`<rect x="${bx1}" y="${yy}" width="${bw}" height="${Math.max(0,h)}" fill="${color(st.ci)}" stroke="var(--surface)" stroke-width="1.5"/>`;acc+=st.take;});
  s+=`</g>`;
  const bx2=bx1+bw+50,fv=res.final*p;
  s+=`<g clip-path="url(#b2)"><rect x="${bx2}" y="${top}" width="${bw}" height="${ph}" fill="var(--empty)"/>`;
  s+=`<rect x="${bx2}" y="${y(fv)}" width="${bw}" height="${ph*fv/100}" fill="var(--sun)"/></g>`;
  s+=`<line x1="${x0-6}" x2="${W-20}" y1="${y(94.5)}" y2="${y(94.5)}" stroke="var(--good)" stroke-dasharray="5 4" stroke-width="2"/>`;
  s+=`<text x="${W-20}" y="${y(94.5)-6}" text-anchor="end" style="fill:var(--good);font-size:10.5px;font-weight:700">94.5 rounds to 100%</text>`;
  s+=`<text x="${bx1+bw/2}" y="${bot+20}" text-anchor="middle" style="font-size:12px">Exact ${r1(res.raw*p)}</text>`;
  s+=`<text x="${bx2+bw/2}" y="${bot+20}" text-anchor="middle" style="font-size:12px;font-weight:700">VA rating ${Math.round(fv)}%</text>`;
  return s+"</svg>";
}
function arc(cx,cy,r,a0,a1){const p=a=>[cx+r*Math.sin(a),cy-r*Math.cos(a)];const[x0,y0]=p(a0),[x1,y1]=p(a1);return `M${x0} ${y0} A${r} ${r} 0 ${a1-a0>Math.PI?1:0} 1 ${x1} ${y1}`;}
function drawPie(res,p){
  const W=300,H=300,cx=150,cy=150,R=105,T=2*Math.PI;
  let s=svg(W,H)+`<circle cx="${cx}" cy="${cy}" r="${R}" fill="none" stroke="var(--empty)" stroke-width="38"/>`;
  let acc=0;const limit=res.raw*p;
  res.steps.forEach(st=>{const a=acc,b=Math.min(acc+st.take,limit);if(b>a+0.05){s+=`<path d="${arc(cx,cy,R,a/100*T,b/100*T-0.006)}" fill="none" stroke="${color(st.ci)}" stroke-width="38"/>`;}acc+=st.take;});
  const m=94.5/100*T;const mo=[cx+(R+26)*Math.sin(m),cy-(R+26)*Math.cos(m)],mi=[cx+(R-26)*Math.sin(m),cy-(R-26)*Math.cos(m)];
  s+=`<line x1="${mi[0]}" y1="${mi[1]}" x2="${mo[0]}" y2="${mo[1]}" stroke="var(--good)" stroke-width="3" stroke-linecap="round"/>`;
  s+=`<text x="${cx}" y="${cy+6}" text-anchor="middle" style="font-family:var(--display);font-weight:800;font-size:56px;fill:var(--primary)">${Math.round(res.final*p)}%</text>`;
  s+=`<text class="lbl" x="${cx}" y="${cy+28}" text-anchor="middle">exact ${r1(limit)} · 94.5 needed</text>`;
  return s+"</svg>";
}
function drawLine(res,p){
  const W=380,H=290,x0=46,x1=W-18,top=18,bot=230;
  const pts=[{v:0,name:"Start"}].concat(res.steps.map(s=>({v:s.combined,name:s.name,ci:s.ci})));
  const n=Math.max(1,pts.length-1);
  const X=i=>x0+(x1-x0)*i/n,Y=v=>bot-(bot-top)*v/100;
  let s=svg(W,H)+`<defs><linearGradient id="lg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--primary)" stop-opacity=".35"/><stop offset="1" stop-color="var(--primary)" stop-opacity="0"/></linearGradient></defs>`;
  for(let v=0;v<=100;v+=20)s+=`<line x1="${x0}" x2="${x1}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/><text class="lbl" x="${x0-8}" y="${Y(v)+4}" text-anchor="end">${v}</text>`;
  s+=`<line x1="${x0}" x2="${x1}" y1="${Y(94.5)}" y2="${Y(94.5)}" stroke="var(--good)" stroke-dasharray="5 4" stroke-width="2"/><text x="${x1}" y="${Y(94.5)-6}" text-anchor="end" style="fill:var(--good);font-size:10.5px;font-weight:700">100% line (94.5)</text>`;
  const shown=p*n;
  let d="",area="";
  for(let i=0;i<=n;i++){
    if(i>shown+1e-6){const k=Math.floor(shown),f=shown-k;if(k<n){const vx=X(k)+(X(k+1)-X(k))*f,vy=Y(pts[k].v+(pts[k+1].v-pts[k].v)*f);d+=` L${vx} ${vy}`;area=d+` L${vx} ${bot} L${X(0)} ${bot} Z`;}break;}
    d+=(i?" L":"M")+X(i)+" "+Y(pts[i].v);area=d+` L${X(i)} ${bot} L${X(0)} ${bot} Z`;
  }
  s+=`<path d="${area}" fill="url(#lg)"/><path d="${d}" fill="none" stroke="var(--primary)" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>`;
  pts.forEach((pt,i)=>{if(i<=shown+1e-6){s+=`<circle cx="${X(i)}" cy="${Y(pt.v)}" r="${i===n?7:5}" fill="${i?color(pt.ci):"var(--muted)"}" stroke="var(--surface)" stroke-width="2.5"/>`;if(i)s+=`<text x="${X(i)}" y="${Y(pt.v)-12}" text-anchor="middle" style="font-size:10px;font-weight:700" class="num">${r1(pt.v)}</text>`;}
    const lab=pt.name.length>9?pt.name.slice(0,8)+"…":pt.name;
    s+=`<text class="lbl" transform="translate(${X(i)},${bot+14}) rotate(30)" style="font-size:10px">${esc(lab)}</text>`;});
  return s+"</svg>";
}
function drawGlass(res,p){
  const W=300,H=320,cx=150;
  const glass=`M70 20 H230 C230 95 165 140 158 160 C165 180 230 225 230 300 H70 C70 225 135 180 142 160 C135 140 70 95 70 20 Z`;
  const comb=res.raw*p/100, left=1-comb;
  const topH=125*left, botH=128*comb;
  // Original look and layering (light-blue sand on top, gold-to-orange sand below, flat levels), drawn as individual grains
  let s=svg(W,H)+`<defs><clipPath id="gc"><path d="${glass}"/></clipPath><linearGradient id="sand" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--s7)"/><stop offset="1" stop-color="var(--sun)"/></linearGradient>${sandTile("sandTop",SAND_TOP,"#8fd9ea",11)}${sandTile("sandBot",SAND_BOT,null,23)}</defs>`;
  s+=`<path d="${glass}" fill="var(--primary-soft)"/>`;
  s+=`<g clip-path="url(#gc)">`;
  if(topH>0.5)s+=`<rect x="60" y="${158-topH}" width="180" height="${topH}" fill="url(#sandTop)"/>`;
  if(botH>0.5)s+=`<rect x="60" y="${300-botH}" width="180" height="${botH+2}" fill="url(#sand)"/><rect x="60" y="${300-botH}" width="180" height="${botH+2}" fill="url(#sandBot)"/>`;
  if(p<1&&p>0){
    const now=performance.now()/1000,top=158,len=Math.max(4,300-botH-top);
    for(let i=0;i<18;i++){const y=top+((now*230+i*len/18)%len),x=cx+Math.sin(i*2.3+now*11)*1.3;
      s+=`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(1.2+(i%3)*0.35).toFixed(2)}" fill="${SAND_BOT[i%SAND_BOT.length]}"/>`;}
  }
  s+=`<line x1="60" x2="240" y1="${300-128*0.945}" y2="${300-128*0.945}" stroke="var(--good)" stroke-dasharray="4 4" stroke-width="2"/></g>`;
  s+=`<path d="${glass}" fill="none" stroke="var(--primary)" stroke-width="3"/><rect x="55" y="10" width="190" height="12" rx="6" fill="var(--primary)"/><rect x="55" y="298" width="190" height="12" rx="6" fill="var(--primary)"/>`;
  s+=`<text x="250" y="${300-128*0.945+4}" style="fill:var(--good);font-size:10.5px;font-weight:700">100%</text>`;
  s+=`<text class="lbl" x="18" y="90">To go</text><text class="lbl num" x="18" y="105">${r1(left*100)}</text>`;
  s+=`<text class="lbl" x="18" y="250">Rated</text><text x="18" y="272" style="font-family:var(--display);font-weight:800;font-size:26px;fill:var(--primary)">${Math.round(res.final*p)}%</text>`;
  return s+"</svg>";
}
const SAND_TOP=["#0fb5d4","#3cc3dc","#6fd3e6","#b9eef7","#0a9bb6","#e6fbff","#53cbe0"];
const SAND_BOT=["#f4b400","#ff9f1c","#ffc94d","#e08a00","#fff1c2","#ffb627","#d97800","#ffd877"];
const SAND_TILES={};
function sandTile(id,cols,base,seedStart){
  if(SAND_TILES[id])return SAND_TILES[id];
  let seed=seedStart;const rnd=()=>{seed=(seed*16807)%2147483647;return (seed-1)/2147483646;};
  const S=40,f=n=>n.toFixed(1);let g="";
  const SAND_COLS=cols;
  for(let i=0;i<170;i++){
    const x=rnd()*S,y=rnd()*S,rx=0.9+rnd()*1.2,ry=rx*(0.55+rnd()*0.4),rot=Math.round(rnd()*180),c=SAND_COLS[Math.floor(rnd()*SAND_COLS.length)];
    for(const [ox,oy] of [[0,0],[-S,0],[S,0],[0,-S],[0,S],[-S,-S],[S,S],[-S,S],[S,-S]]){
      const nx=x+ox,ny=y+oy;if(nx<-3||nx>S+3||ny<-3||ny>S+3)continue;
      g+=`<ellipse cx="${f(nx)}" cy="${f(ny)}" rx="${rx.toFixed(2)}" ry="${ry.toFixed(2)}" transform="rotate(${rot} ${f(nx)} ${f(ny)})" fill="${c}"/>`;
    }
  }
  SAND_TILES[id]=`<pattern id="${id}" width="${S}" height="${S}" patternUnits="userSpaceOnUse">${base?`<rect width="${S}" height="${S}" fill="${base}"/>`:""}${g}</pattern>`;
  return SAND_TILES[id];
}
const DRAW={bar:drawBar,pie:drawPie,line:drawLine,glass:drawGlass};

/* ---------- render ---------- */
function renderChart(res){
  const stage=$("stage");const f=DRAW[state.view];
  animate(p=>{stage.innerHTML=f(res,p);});
  $("legend").innerHTML=res.steps.map(st=>`<span><i style="background:${color(st.ci)}"></i>${esc(st.name)} · ${st.rating}%</span>`).join("")+(state.view==="bar"?`<span><i style="background:var(--sun)"></i>Official rounded rating</span>`:"");
}
function renderSummary(res){
  $("bigRating").innerHTML=res.final+"<small>%</small>";
  $("fExact").textContent=r1(res.raw);
  $("fLeft").textContent=r1(res.rem);
  $("fGap").textContent=res.final>=100?"Done":r1(Math.max(0,94.5-res.raw))+" pts";
  const st=$("status");
  const next=MILESTONES.find(m=>m.at>res.final);
  if(res.final>=100){st.className="status done";st.textContent="You've reached a 100% combined rating. Well earned.";}
  else if(res.raw===0){st.className="status";st.textContent="Add your first rating below to see where you stand.";}
  else{st.className="status";st.textContent=`You're ${Math.round(res.raw/94.5*100)}% of the way to the 100% line. Next milestone: ${next.at}%.`;}
}
function renderMilestones(res){
  const next=MILESTONES.find(m=>m.at>res.final);
  $("stops").innerHTML=MILESTONES.map(m=>`<div class="stop${res.final>=m.at?" on":""}${next&&m===next?" next":""}"><b>${m.at}%</b>${m.text}</div>`).join("");
  requestAnimationFrame(()=>{$("trackFill").style.width=Math.min(100,res.raw/94.5*100)+"%";});
}
function renderNeed(res,conds){
  const line=$("needLine"),tbl=$("needTable");
  if(res.final>=100){line.innerHTML="Your combined rating is already <b>100%</b>.";tbl.innerHTML="";return;}
  const exact=100*(1-5.5/res.rem);
  let first=null;
  let rows=`<tr><th>If you add</th><th class="r">New exact</th><th class="r">New VA rating</th></tr>`;
  for(let r=10;r<=100;r+=10){
    const c=calc(conds.concat([{name:"New",rating:r,bilat:false}]));
    const hit=c.final>=100;const isFirst=hit&&first===null;if(isFirst)first=r;
    rows+=`<tr class="${hit?"hit":""}${isFirst?" first":""}"><td class="num">+${r}%</td><td class="r num">${r1(c.raw)}</td><td class="r num">${c.final}%${hit?" ✓":""}</td></tr>`;
  }
  tbl.innerHTML=rows;
  line.innerHTML=`You have ${r1(res.rem)} points still to go. One new condition would need to cover at least <b>${r1(Math.max(0,exact))}%</b> of that. VA ratings come in 10% steps, so that means a new rating of <b>${first}%</b> or higher. Several smaller ratings can also get you there, since each one shrinks what's left.`;
}
function renderMath(res){
  let h=`<tr><th>Condition</th><th class="r">Rating</th><th class="r">Left before</th><th class="r">Takes</th><th class="r">Combined</th></tr>`;
  if(res.bilInfo)h+=`<tr><td colspan="5" style="white-space:normal;color:var(--muted)">Bilateral: ${esc(res.bilInfo.names.join(" + "))} combine to ${res.bilInfo.base}, plus a 10% factor of ${r1(res.bilInfo.factor)} = ${r1(res.bilInfo.val)}</td></tr>`;
  res.steps.forEach(st=>{h+=`<tr><td><span class="dot" style="display:inline-block;margin-right:8px;background:${color(st.ci)}"></span>${esc(st.name)}</td><td class="r num">${r1(st.rating)}%</td><td class="r num">${r1(st.before)}</td><td class="r num">${r1(st.take)}</td><td class="r num">${r1(st.combined)}</td></tr>`;});
  h+=`<tr><td><b>Total</b></td><td></td><td></td><td></td><td class="r num"><b>${r1(res.raw)} → ${Math.round(res.raw)} → ${res.final}%</b></td></tr>`;
  $("mathTable").innerHTML=h;
}
const depsNow=(o={})=>({spouse:state.paySpouse,kids:state.payKids,parents:state.payParents,school:state.paySchool,aa:state.payAA,k:state.smcK,...o});
function payFor(r,spouse,kids,parents=state.payParents,school=state.paySchool,aa=state.payAA){return basicPay(PAY,r,{spouse,kids,parents,school,aa});}
// Basic rate plus any SMC-K awards (the veteran's own rate plus SMC-K is capped at the SMC-L rate)
function rowPay(r){return ratingPay(PAY,r,depsNow());}
// An SMC level replaces the basic rate; dependents add the same amounts as at 100%
function smcPay(level){return smcLevelPay(PAY,level,depsNow());}
// TDIU (38 CFR 4.16(a)): one service-connected condition at 60%+, or a combined 70%+ with one condition at 40%+.
// Both-sides (bilateral) conditions count as one condition, using their combined value with the bilateral factor.
// VA can also count conditions from one cause or one body system as one, and can grant TDIU below these levels
// in exceptional cases (4.16(b)), so this is a guide, not a decision.
function tdiuCheck(res){
  const vals=state.conds.filter(c=>c.rating>0&&!(res.bilInfo&&c.bilat)).map(c=>c.rating);
  if(res.bilInfo)vals.push(res.bilInfo.val);
  const top=Math.max(0,...vals),one60=top>=60,c70=res.final>=70&&top>=40;
  return {meets:one60||c70,one60,c70,top};
}
// TDIU pays at the 100% rate (with the same dependent amounts and SMC-K); the rating itself doesn't change.
const tdiuOn=res=>state.payTDIU&&res.final<100;
function myPay(res){return state.smcLevel?smcPay(state.smcLevel):rowPay(tdiuOn(res)?100:res.final);}
const money=n=>n.toLocaleString("en-US",{style:"currency",currency:"USD"});
function renderPay(res){
  const list=$("payList"),lvl=state.smcLevel,k=Math.min(3,state.smcK||0);
  $("payAA").disabled=!state.paySpouse;
  const tdiu=tdiuOn(res),tc=tdiuCheck(res);
  const rows=RATINGS.map(r=>({lab:r+"%",v:rowPay(r),you:!lvl&&!tdiu&&r===res.final,top:r===100}));
  rows.push({lab:"TDIU",v:rowPay(100),you:!lvl&&tdiu,top:true,tdiu:true});
  if(lvl)rows.push({lab:lvl,v:smcPay(lvl),you:true,top:true,smc:true});
  const max=Math.max(1,...rows.map(x=>x.v));
  list.innerHTML=rows.map(x=>`<div class="prow${x.you?" you":""}${x.top?" top":""}${x.smc?" smc":""}${x.tdiu?" tdiu":""}"><span class="pct">${x.smc?`<small>SMC</small>${x.lab}`:x.lab}</span><span class="ptrack"><span class="pfill" data-w="${(x.v/max*100).toFixed(2)}"></span></span><span class="amt">${money(x.v)}</span></div>`).join("");
  requestAnimationFrame(()=>requestAnimationFrame(()=>list.querySelectorAll(".pfill").forEach(f=>{f.style.width=f.dataset.w+"%";})));
  const kTxt=k?` with ${k} SMC-K award${k>1?"s":""}`:"";
  let line;
  if(lvl){
    const v=smcPay(lvl),b=rowPay(100);
    line=`With SMC-${lvl}${PAY.smc.withK.includes(lvl)?kTxt:""} (highlighted), you'd receive about <b>${money(v)}</b> a month, or ${money(v*12)} a year. That's <b>${money(v-b)}</b> more than the 100% basic rate. SMC-${lvl} is paid in place of the basic rate.${k&&!PAY.smc.withK.includes(lvl)?` SMC-K isn't added to SMC-${lvl}.`:""}`;
  }else if(tdiu){
    const v=rowPay(100),base=rowPay(res.final);
    line=`With TDIU${kTxt} (highlighted), you'd receive about <b>${money(v)}</b> a month, or ${money(v*12)} a year, the same as the 100% rate. That's <b>${money(v-base)}</b> more than your ${res.final}% rate. Your rating itself stays at ${res.final}%.`;
  }else{
    const now=rowPay(res.final),top=rowPay(100);
    line=res.final>=100
      ?`At 100%${kTxt}, you'd receive about <b>${money(now)}</b> a month, or ${money(now*12)} a year. If VA awards you a Special Monthly Compensation level, pick it above to see your SMC pay.`
      :`At your current ${res.final}% rating${kTxt} (highlighted), you'd receive about <b>${money(now)}</b> a month, or ${money(now*12)} a year. Reaching 100% would add <b>${money(top-now)}</b> a month.`;
  }
  if(res.final<100&&!lvl){
    const why=tc.one60?`you have a condition rated ${+r1(tc.top)}%`:tc.c70?`your combined rating is ${res.final}% with a condition at ${+r1(tc.top)}%`:"";
    line+=tc.meets
      ?(tdiu?"":` <br><br>Your ratings meet the TDIU rating requirement (${why}). If your service-connected conditions keep you from holding a steady job, check "Awarded TDIU" to see TDIU pay, and ask a VSO about applying.`)
      :` <br><br>TDIU (paid at the 100% rate) usually needs one condition at 60%+, or a combined 70%+ with one condition at 40%+. Your ratings don't meet that yet.`;
  }
  $("payLine").innerHTML=line;
  $("tdiuBox").hidden=res.final>=100;
  $("payNote").innerHTML=`Monthly amounts from VA.gov, effective ${PAY.effective}. Pay at 10% and 20% doesn't change with dependents. Count a child over 18 under "Children over 18 in school" only while they're in a VA-approved school program; VA pays a separate, higher amount for each one. A child of any age who became permanently unable to support themselves before 18 counts under "Children under 18." VA counts up to 2 dependent parents, and whether a parent qualifies depends on their income. Aid and Attendance for a spouse applies at 30% and above. Rates rise each December 1 with the cost-of-living adjustment. <a href="${PAY.source}" target="_blank" rel="noopener" style="color:var(--primary)">See the full VA rate tables</a>.<br><br><b>Special Monthly Compensation (SMC)</b> is extra pay VA awards for specific situations, like loss of use of a hand, foot or creative organ, blindness, being housebound, or needing help with daily activities. SMC-K pays ${money(PAY.smc.k)} per award, up to 3 awards, on top of the basic rate at any rating (0% included) and on top of SMC-L through N½ and SMC-S, but not SMC-O/P or R. By law, SMC-K can't raise your own rate above the SMC-L rate (basic rate or SMC-S) or the SMC-O rate (SMC-L through N½). SMC-L and higher levels are paid in place of the basic rate, and dependents add the same amounts as at 100%. Only VA decides whether you qualify. <a href="${PAY.smc.source}" target="_blank" rel="noopener" style="color:var(--primary)">See VA's SMC rate tables</a>.<br><br><b>TDIU</b> (Total Disability based on Individual Unemployability) pays at the 100% rate, including the same dependent amounts and SMC-K awards, when service-connected conditions keep you from holding a steady job that supports you. Odd jobs (marginal employment) don't count against it. Your rating doesn't change. The usual requirement is one condition at 60% or more, or a combined 70% or more with one condition at 40% or more (38 CFR 4.16). Conditions on both sides, or from one cause or one body system, can count as one, and VA can grant TDIU below these levels in some cases. Only VA decides whether you qualify. <a href="https://www.va.gov/disability/eligibility/special-claims/unemployability/" target="_blank" rel="noopener" style="color:var(--primary)">Read about TDIU on VA.gov</a>.`;
}
function renderLedger(){
  const L=$("ledger");
  if(!state.conds.length){L.innerHTML=`<p class="hint">No ratings yet. Add the first condition from your decision letter.</p>`;return;}
  L.innerHTML=state.conds.map((c,i)=>`<div class="row" data-id="${c.id}">
    <span class="dot" style="background:${color(i)}"></span>
    <input type="text" id="n${c.id}" aria-label="Condition name" value="${esc(c.name)}" placeholder="Condition name">
    <select id="r${c.id}" aria-label="Rating">${RATINGS.map(r=>`<option value="${r}"${r==c.rating?" selected":""}>${r}%</option>`).join("")}</select>
    <label class="bil"><input type="checkbox" id="b${c.id}"${c.bilat?" checked":""}>Both sides</label>
    <button class="del" aria-label="Remove ${esc(c.name||"condition")}">×</button></div>`).join("");
}
function update(redrawLedger){
  if(redrawLedger)renderLedger();
  $("exampleNote").hidden=!state.isExample;
  const res=calc(state.conds);
  renderSummary(res);renderMilestones(res);renderChart(res);renderPay(res);renderNeed(res,state.conds);renderMath(res);save();
}
function touched(){state.isExample=false;}

$("ledger").addEventListener("change",e=>{const row=e.target.closest(".row");if(!row)return;const c=state.conds.find(x=>x.id==row.dataset.id);
  if(e.target.tagName==="SELECT")c.rating=+e.target.value;
  else if(e.target.type==="checkbox")c.bilat=e.target.checked;
  else if(e.target.type==="text")c.name=e.target.value;
  touched();update(false);});
$("ledger").addEventListener("click",e=>{if(!e.target.classList.contains("del"))return;const id=e.target.closest(".row").dataset.id;state.conds=state.conds.filter(c=>c.id!=id);touched();update(true);});
$("addBtn").addEventListener("click",()=>{const c={id:++uid,name:"",rating:10,bilat:false};state.conds.push(c);touched();update(true);const el=document.getElementById("n"+c.id);if(el)el.focus();});
document.querySelectorAll(".picker:not(.gpick) button").forEach(b=>b.addEventListener("click",()=>{state.view=b.dataset.view;document.querySelectorAll(".picker:not(.gpick) button").forEach(x=>x.setAttribute("aria-pressed",x===b));save();renderChart(calc(state.conds));}));
document.querySelectorAll(".picker:not(.gpick) button").forEach(x=>x.setAttribute("aria-pressed",x.dataset.view===state.view));
$("replay").addEventListener("click",()=>renderChart(calc(state.conds)));
/* ---------- tabs ---------- */
const TAB_IDS=["tracker","appts","claims","games","account"];
const capz=s=>s[0].toUpperCase()+s.slice(1);
function showTab(t){
  if(!TAB_IDS.includes(t))t="tracker";
  TAB_IDS.forEach(k=>{$("tab"+capz(k)).hidden=k!==t;$("tabBtn"+capz(k)).setAttribute("aria-selected",k===t);});
  const g=t==="games";
  if(g&&!G.started)newGame();
  if(!g){dodgePause();setFull(false);}
  if(t==="tracker"){const res=calc(state.conds);renderChart(res);renderPay(res);}
  if(t==="claims")renderClaims();
  if(t==="account")renderAcctTab(true);
  try{localStorage.setItem("road100tab",t)}catch(e){}
}
TAB_IDS.forEach(k=>$("tabBtn"+capz(k)).addEventListener("click",()=>showTab(k)));

/* ---------- game: Combine It! ---------- */
const G={round:0,total:10,score:0,streak:0,best:0,q:null,started:false};
try{G.best=+localStorage.getItem("road100best")||0}catch(e){}
const POOL=[10,10,20,20,30,30,40,40,50,60,70,80,90];
const pick=a=>a[Math.floor(Math.random()*a.length)];
function shuffle(a){for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;}
function makeQ(round){
  const n=round<3?2:round<7?3:4;
  const rs=Array.from({length:n},()=>pick(POOL)).sort((a,b)=>b-a);
  const res=calc(rs.map(r=>({name:r+"%",rating:r,bilat:false})));
  const ans=res.final, sum=rs.reduce((a,b)=>a+b,0), naive=Math.min(100,Math.round(sum/10)*10);
  const opts=[ans];
  [naive,ans+10,ans-10,ans+20,ans-20,ans+30].forEach(v=>{if(opts.length<4&&v>=10&&v<=100&&!opts.includes(v))opts.push(v);});
  return {rs,res,ans,sum,naive,opts:shuffle(opts)};
}
function explain(q){
  let left=100;const parts=[`Start with 100.`];
  q.res.steps.forEach(s=>{parts.push(`${s.rating}% of ${r1(left)} is ${r1(s.take)}, leaving ${r1(s.after)}.`);left=s.after;});
  parts.push(`That's ${r1(q.res.raw)} combined, which rounds to <b>${q.ans}%</b>.`);
  return parts.join(" ");
}
function renderStats(){
  $("gRound").textContent=Math.min(G.round+1,G.total)+"/"+G.total;
  $("gScore").textContent=G.score;$("gStreak").textContent=G.streak;$("gBest").textContent=G.best;
}
function newGame(){G.round=0;G.score=0;G.streak=0;G.started=true;nextRound();}
function nextRound(){
  G.q=makeQ(G.round);
  $("gQ").textContent=G.round===3?"Level up: three ratings now!":G.round===7?"Final stage: four ratings!":"What's the combined VA rating?";
  $("gChips").innerHTML=G.q.rs.map((r,i)=>`${i?'<span class="amp">&amp;</span>':""}<span class="chip" style="border-color:${color(i)};background:color-mix(in srgb,${color(i)} 16%,var(--surface));animation-delay:${i*90}ms">${r}%</span>`).join("");
  $("gAnswers").innerHTML=G.q.opts.map(v=>`<button data-v="${v}">${v}%</button>`).join("");
  $("gFeedback").innerHTML="";$("gNext").hidden=true;
  renderStats();
}
$("gAnswers").addEventListener("click",e=>{
  const b=e.target.closest("button");if(!b||b.disabled)return;
  const v=+b.dataset.v,q=G.q,ok=v===q.ans;
  $("gAnswers").querySelectorAll("button").forEach(x=>{x.disabled=true;if(+x.dataset.v===q.ans)x.classList.add("right");});
  if(ok){G.score+=100+25*G.streak;G.streak++;confetti();}
  else{b.classList.add("wrong");G.streak=0;}
  const hint=!ok&&v===q.naive&&q.naive!==q.ans?` Adding them gives ${q.sum}, but the VA combines ratings instead of adding them.`:"";
  $("gFeedback").innerHTML=(ok?`<span class="yes"><b>Correct!</b></span> `:`<span class="no"><b>Not quite.</b></span>${hint} `)+explain(q);
  G.round++;
  if(G.round>=G.total){
    const newBest=G.score>G.best;if(newBest){G.best=G.score;try{localStorage.setItem("road100best",G.best)}catch(e){}}
    $("gFeedback").innerHTML+=`<br><br><b>Game over! Final score: ${G.score}.</b>${newBest?" That's a new best score!":""}`;
    if(newBest)setTimeout(confetti,300);
    $("gNext").textContent="Play again";
  }else{$("gNext").textContent="Next round";}
  $("gNext").hidden=false;renderStats();$("gNext").focus({preventScroll:true});
});
$("gNext").addEventListener("click",()=>{if(G.round>=G.total)newGame();else nextRound();});

/* ---------- confetti ---------- */
let confettiRun=null;
function confetti(){
  if(reduce)return;
  const cv=$("confetti"),ctx=cv.getContext("2d"),dpr=window.devicePixelRatio||1;
  cv.width=innerWidth*dpr;cv.height=innerHeight*dpr;ctx.scale(dpr,dpr);
  const cs=getComputedStyle(document.documentElement);
  const cols=[1,2,3,4,5,6,7].map(i=>cs.getPropertyValue("--s"+i).trim()||"#3b8eea");
  const ps=Array.from({length:120},()=>({x:innerWidth/2,y:innerHeight*0.45,vx:(Math.random()-.5)*14,vy:-Math.random()*13-4,s:Math.random()*7+4,r:Math.random()*6,vr:(Math.random()-.5)*.3,c:pick(cols)}));
  if(confettiRun)cancelAnimationFrame(confettiRun);
  const t0=performance.now();
  const step=now=>{
    ctx.clearRect(0,0,innerWidth,innerHeight);
    ps.forEach(p=>{p.vy+=.35;p.vx*=.99;p.x+=p.vx;p.y+=p.vy;p.r+=p.vr;ctx.save();ctx.translate(p.x,p.y);ctx.rotate(p.r);ctx.fillStyle=p.c;ctx.fillRect(-p.s/2,-p.s/4,p.s,p.s/2);ctx.restore();});
    if(now-t0<1800)confettiRun=requestAnimationFrame(step);else ctx.clearRect(0,0,innerWidth,innerHeight);
  };
  confettiRun=requestAnimationFrame(step);
}

/* ---------- game: Dodge the Drill ---------- */
let DW=360,DH=480,isLand=false;
const cv=$("dCanvas"),dx=cv.getContext("2d",{alpha:false,desynchronized:true});
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const LEVELS=[
  {title:"Level 1: The Recruiter",text:"A recruiter with a clipboard has spotted you. Stay out of reach for 25 seconds.",time:25,foes:[["rec",180,70]]},
  {title:"Level 2: The Drill Sergeant",text:"He's faster, and when he gets close he winds up and lunges. Watch for the red \"!\" and sidestep. Survive 30 seconds.",time:30,foes:[["drill",180,70]]},
  {title:"Level 3: The Whole Cadre",text:"Two recruiters and two drill sergeants, all at once. Survive 40 seconds to graduate.",time:40,foes:[["rec",50,50],["rec",310,50],["drill",50,230],["drill",310,230]]}
];
const SAY={rec:["Sign here!","Free college!","See the world!","Just one more form!","Got a minute?","Ask me about bonuses!"],
  drill:["Move it, Private!","Hurry up!","Is that a smile?","Get back here!","Double time!","I can't hear you!"]};
const CATCH={rec:"Gotcha! Sign here.",drill:"Drop and give me 20!"};
const NAME={rec:"Recruiter",drill:"Drill Sgt"};
const D={state:"locked",level:0,lives:3,score:0,t:LEVELS[0].time,p:null,foes:[],stars:[],bolt:null,boltIn:6,pops:[],keys:{},joy:null,last:0,raf:0,shake:0,clock:0};
// Player size: scales the soldier, the cadre, the pickups and their labels together (saved per device)
const SIZES={small:0.75,medium:1,large:1.35};
let dSize="medium";
try{const v=localStorage.getItem("road100dodgeSize");if(SIZES[v])dSize=v;}catch(e){}
const SZ=()=>SIZES[dSize];
function sprite(x,y,fn){const k=SZ();dx.save();dx.translate(x,y);dx.scale(k,k);fn();dx.restore();}
function setSize(v){
  if(!SIZES[v])return;dSize=v;
  try{localStorage.setItem("road100dodgeSize",v)}catch(e){}
  document.querySelectorAll(".sizepick button").forEach(b=>b.setAttribute("aria-pressed",b.dataset.size===v));
  const k=SZ();
  if(D.p){D.p.r=13*k;D.p.x=clamp(D.p.x,14+D.p.r,DW-14-D.p.r);D.p.y=clamp(D.p.y,14+D.p.r,DH-14-D.p.r);if(D.state==="play")D.p.inv=Math.max(D.p.inv,1);}
  D.foes.forEach(f=>{f.r=(f.k==="drill"?15:14)*k;});
  draw();
}
document.querySelectorAll(".sizepick button").forEach(b=>b.addEventListener("click",()=>setSize(b.dataset.size)));
let COL={};
function readCols(){const cs=getComputedStyle(document.documentElement),g=n=>cs.getPropertyValue(n).trim();
  COL={grass:g("--grass"),grass2:g("--grass2"),primary:g("--primary"),sun:g("--sun"),ink:g("--ink"),bad:g("--bad"),good:g("--good")};}
function sizeCanvas(){const r=cv.getBoundingClientRect();if(!r.width)return;const dpr=window.devicePixelRatio||1;cv.width=Math.round(r.width*dpr);cv.height=Math.round(r.height*dpr);}
function spawnPt(minD){for(let k=0;k<40;k++){const x=34+Math.random()*(DW-68),y=44+Math.random()*(DH-88);if(!D.p||Math.hypot(x-D.p.x,y-D.p.y)>minD)return{x,y,ph:Math.random()*6};}return{x:DW/2,y:DH/2,ph:0};}
function setupLevel(i){
  D.level=i;const L=LEVELS[i];D.t=L.time;
  const sk=SZ();
  D.p={x:DW/2,y:DH-80,r:13*sk,boost:0,inv:1.2,face:-Math.PI/2};
  D.foes=L.foes.map(([k,x,y])=>({k,x:x*DW/360,y:y*DH/480,r:(k==="drill"?15:14)*sk,sp:k==="drill"?104+i*4:86+i*4,seed:Math.random()*6,mode:"chase",mt:0,cd:1.5+Math.random(),dir:0,say:1.5+Math.random()*3,face:Math.PI/2}));
  D.stars=[spawnPt(60),spawnPt(60)];D.bolt=null;D.boltIn=6+Math.random()*4;D.pops=[];D.joy=null;D.keys={};
}
function startLevel(i){setupLevel(i);D.state="play";D.last=performance.now();hideOverlay();hud();loop();}
function newRun(){D.lives=3;D.score=0;startLevel(0);}
function loop(){cancelAnimationFrame(D.raf);
  const step=now=>{if(D.state!=="play"){draw();return;}const dt=Math.min(0.033,(now-D.last)/1000);D.last=now;dodgeUpdate(dt);draw();hud();if(D.state==="play")D.raf=requestAnimationFrame(step);};
  D.raf=requestAnimationFrame(step);}
function pop(x,y,text,life,f){D.pops.push({x,y,text,life,max:life,f});if(D.pops.length>8)D.pops.shift();}
function dodgeUpdate(dt){
  D.clock+=dt;const p=D.p;
  let ix=0,iy=0;
  if(D.keys.l)ix--;if(D.keys.r)ix++;if(D.keys.u)iy--;if(D.keys.d)iy++;
  const il=Math.hypot(ix,iy);if(il>1){ix/=il;iy/=il;}
  const ps=185*(p.boost>0?1.6:1);
  p.x=clamp(p.x+ix*ps*dt,14+p.r,DW-14-p.r);p.y=clamp(p.y+iy*ps*dt,14+p.r,DH-14-p.r);
  if(il>0.1)p.face=Math.atan2(iy,ix);
  p.boost=Math.max(0,p.boost-dt);p.inv=Math.max(0,p.inv-dt);
  D.foes.forEach(f=>{
    const ddx=p.x-f.x,ddy=p.y-f.y,dist=Math.hypot(ddx,ddy)||1;
    let ang=Math.atan2(ddy,ddx),sp=f.sp;
    if(f.k==="rec"){ang+=Math.sin(D.clock*1.7+f.seed)*0.55;}
    else{
      f.cd-=dt;
      if(f.mode==="chase"&&f.cd<=0&&dist<190){f.mode="wind";f.mt=0.45;}
      if(f.mode==="wind"){sp=0;f.mt-=dt;f.dir=ang;if(f.mt<=0){f.mode="dash";f.mt=0.55;}}
      else if(f.mode==="dash"){ang=f.dir;sp=285;f.mt-=dt;if(f.mt<=0){f.mode="chase";f.cd=2+Math.random()*1.4;}}
    }
    if(p.inv>0&&f.mode!=="dash")sp*=0.5;
    f.x+=Math.cos(ang)*sp*dt;f.y+=Math.sin(ang)*sp*dt;if(sp>0)f.face=ang;
    f.say-=dt;if(f.say<=0){f.say=3.5+Math.random()*3;pop(f.x,f.y,pick(SAY[f.k]),1.8,f);}
  });
  for(let a=0;a<D.foes.length;a++)for(let b=a+1;b<D.foes.length;b++){
    const A=D.foes[a],B=D.foes[b],sx=B.x-A.x,sy=B.y-A.y,l=Math.hypot(sx,sy)||1,min=A.r+B.r+4;
    if(l<min){const k=(min-l)/2;A.x-=sx/l*k;A.y-=sy/l*k;B.x+=sx/l*k;B.y+=sy/l*k;}}
  D.foes.forEach(f=>{f.x=clamp(f.x,14+f.r,DW-14-f.r);f.y=clamp(f.y,14+f.r,DH-14-f.r);});
  if(p.inv<=0){const f=D.foes.find(f=>Math.hypot(p.x-f.x,p.y-f.y)<p.r+f.r-3);if(f){caught(f);if(D.state!=="play")return;}}
  D.stars.forEach((s,i)=>{if(Math.hypot(p.x-s.x,p.y-s.y)<p.r+11*SZ()){D.score+=50;pop(s.x,s.y-6,"+50",0.9);D.stars[i]=spawnPt(90);}});
  if(D.bolt){D.bolt.life-=dt;
    if(Math.hypot(p.x-D.bolt.x,p.y-D.bolt.y)<p.r+12*SZ()){p.boost=3;pop(p.x,p.y,"Speed boost!",1.2);D.bolt=null;D.boltIn=8+Math.random()*5;}
    else if(D.bolt.life<=0){D.bolt=null;D.boltIn=7+Math.random()*5;}}
  else{D.boltIn-=dt;if(D.boltIn<=0)D.bolt={...spawnPt(110),life:6};}
  D.pops=D.pops.filter(q=>(q.life-=dt)>0);
  D.shake=Math.max(0,D.shake-dt);
  D.t-=dt;D.score+=10*dt;
  if(D.t<=0){D.t=0;levelClear();}
}
function caught(f){
  D.lives--;D.p.inv=1.6;D.shake=reduce?0:0.35;
  pop(f.x,f.y,CATCH[f.k],1.6,f);
  D.foes.forEach(o=>{const a=Math.atan2(o.y-D.p.y,o.x-D.p.x);o.x=clamp(D.p.x+Math.cos(a)*130,14+o.r,DW-14-o.r);o.y=clamp(D.p.y+Math.sin(a)*130,14+o.r,DH-14-o.r);o.mode="chase";o.cd=1.5;});
  try{if(navigator.vibrate)navigator.vibrate(120)}catch(e){}
  if(D.lives<=0)endRun(false);
}
function levelClear(){
  const bonus=250*(D.level+1);D.score+=bonus;
  if(D.level===LEVELS.length-1){endRun(true);return;}
  D.state="between";confetti();hud();
  const n=LEVELS[D.level+1];
  overlay(`<h3>Level ${D.level+1} cleared!</h3><p>+${bonus} bonus · Score ${Math.round(D.score)}</p><p><b style="color:var(--ink)">${n.title}</b><br>${n.text}</p><button class="add" data-act="next">Start level ${D.level+2}</button>`);
}
function endRun(won){
  if(won)D.score+=D.lives*100;
  D.state="over";hud();const final=Math.round(D.score),reached=D.level+1;
  if(won)confetti();
  overlay(`<h3>${won?"You graduated!":"Caught!"}</h3><div class="big num">${final}</div><p>${won?`The cadre never caught you. +${D.lives*100} for lives left.`:`You made it to level ${reached}.`}</p><p id="dPostMsg">Saving your score…</p><button class="add" data-act="again">Play again</button>`);
  postScore(final,reached,won);
}
function dodgePause(){if(D.state==="play"){D.state="paused";D.keys={};D.joy=null;overlay(`<h3>Paused</h3><p>Take a breather. The cadre will wait.</p><button class="add" data-act="resume">Resume</button>`);}}
function resume(){D.state="play";D.last=performance.now();hideOverlay();loop();}
function overlay(html){const o=$("dOverlay");o.innerHTML=`<div class="ocard">${html}</div>`;o.hidden=false;}
function hideOverlay(){$("dOverlay").hidden=true;}
function hud(){
  $("dLevel").textContent=(D.level+1)+"/"+LEVELS.length;
  $("dTime").textContent=Math.max(0,Math.ceil(D.t));
  $("dLives").textContent="♥".repeat(Math.max(0,D.lives))||"–";
  $("dScore").textContent=Math.round(D.score);
}

/* drawing */
function rr(x,y,w,h,r){dx.beginPath();dx.moveTo(x+r,y);dx.arcTo(x+w,y,x+w,y+h,r);dx.arcTo(x+w,y+h,x,y+h,r);dx.arcTo(x,y+h,x,y,r);dx.arcTo(x,y,x+w,y,r);dx.closePath();}
function circ(x,y,r,fill,stroke,lw){dx.beginPath();dx.arc(x,y,r,0,Math.PI*2);if(fill){dx.fillStyle=fill;dx.fill();}if(stroke){dx.strokeStyle=stroke;dx.lineWidth=lw||2;dx.stroke();}}
function shadow(x,y,r){dx.fillStyle="rgba(0,0,0,.14)";dx.beginPath();dx.ellipse(x,y+r*0.75,r*0.95,r*0.45,0,0,Math.PI*2);dx.fill();}
function label(x,y,t,size,colr){dx.font=`800 ${size||10}px "Nunito Sans",system-ui,sans-serif`;dx.textAlign="center";dx.lineWidth=3;dx.strokeStyle="rgba(255,255,255,.9)";dx.strokeText(t,x,y);dx.fillStyle=colr||COL.ink;dx.fillText(t,x,y);}
function star(x,y,r){dx.beginPath();for(let i=0;i<10;i++){const a=-Math.PI/2+i*Math.PI/5,rad=i%2?r*0.45:r;dx.lineTo(x+Math.cos(a)*rad,y+Math.sin(a)*rad);}dx.closePath();dx.fillStyle=COL.sun;dx.fill();dx.strokeStyle="#c97700";dx.lineWidth=1.5;dx.stroke();}
// Sprites are drawn at their medium size around (0,0), then scaled by the player-size setting
function drawPlayer(p){
  if(p.inv>0&&Math.floor(D.clock*12)%2)return;
  sprite(p.x,p.y,()=>{
    const r=p.r/SZ();
    shadow(0,0,r);
    if(p.boost>0){for(let k=1;k<=3;k++)circ(-Math.cos(p.face)*k*7,-Math.sin(p.face)*k*7,r-k*2,"rgba(59,142,234,"+(0.25-k*0.06)+")");}
    circ(0,0,r,COL.primary,"#1f5fae",2);
    const hx=Math.cos(p.face)*3,hy=Math.sin(p.face)*3;
    circ(hx,hy,8.5,"#5f7336","#3f4d22",1.5);
    dx.strokeStyle="#7d9447";dx.lineWidth=1.2;dx.beginPath();dx.arc(hx,hy,5,0,Math.PI*2);dx.stroke();
    label(0,-r-6,"YOU",9,COL.primary);
  });
}
function drawFoe(f){
  sprite(f.x,f.y,()=>{
    const r=f.r/SZ();
    shadow(0,0,r);
    if(f.k==="drill"&&f.mode==="dash"){dx.strokeStyle="rgba(214,58,94,.45)";dx.lineWidth=2;for(let k=-1;k<=1;k++){const ox=-Math.cos(f.face)*r,oy=-Math.sin(f.face)*r,px=-Math.sin(f.face)*k*7,py=Math.cos(f.face)*k*7;dx.beginPath();dx.moveTo(ox+px,oy+py);dx.lineTo(ox*2.2+px,oy*2.2+py);dx.stroke();}}
    if(f.k==="rec"){
      circ(0,0,r,"#4d5d7a","#2f3a4f",2);
      dx.save();dx.rotate(f.face);dx.fillStyle="#fff";dx.strokeStyle="#8a6d3b";dx.lineWidth=1.5;dx.fillRect(r-3,-7,10,13);dx.strokeRect(r-3,-7,10,13);dx.fillStyle="#8a6d3b";dx.fillRect(r,-8.5,4,3);dx.restore();
      circ(0,0,8,"#ffffff","#1b2540",1.5);
      dx.fillStyle="#1b2540";dx.beginPath();dx.arc(0,0,8.5,f.face-0.9,f.face+0.9);dx.lineTo(0,0);dx.fill();
    }else{
      const winding=f.mode==="wind";
      circ(0,0,r,winding?COL.bad:"#6b7f3a",winding?"#9e1f3d":"#3f4d22",2);
      circ(0,0,12,"#a8743d","#6e4a22",1.8);
      circ(0,0,6.5,"#87582a",null);
      dx.strokeStyle="#5c3b18";dx.lineWidth=1.3;dx.beginPath();dx.moveTo(-4,0);dx.lineTo(4,0);dx.moveTo(0,-4);dx.lineTo(0,4);dx.stroke();
      if(winding)label(0,-r-8,"!",20,COL.bad);
    }
    label(0,r+14,NAME[f.k],9);
  });
}
function drawPop(q){
  const k=SZ();
  const x=q.f?q.f.x:q.x,y=(q.f?q.f.y-q.f.r-22*k:q.y)-(1-q.life/q.max)*8*k;
  dx.globalAlpha=Math.min(1,q.life*3);
  dx.font=`800 ${11*k}px "Nunito Sans",system-ui,sans-serif`;
  const w=dx.measureText(q.text).width+14*k,bx=clamp(x-w/2,4,DW-w-4);
  dx.fillStyle="#fff";dx.strokeStyle="rgba(27,37,64,.25)";dx.lineWidth=1;rr(bx,y-13*k,w,19*k,9*k);dx.fill();dx.stroke();
  if(q.f){dx.beginPath();dx.moveTo(x-4*k,y+6*k);dx.lineTo(x+4*k,y+6*k);dx.lineTo(x,y+11*k);dx.fill();}
  dx.fillStyle=COL.ink;dx.textAlign="center";dx.fillText(q.text,bx+w/2,y+1*k);
  dx.globalAlpha=1;
}
function draw(){
  if(!cv.width)return;
  const s=cv.width/DW;dx.setTransform(s,0,0,s,0,0);
  if(D.shake>0){const m=D.shake*14;dx.translate((Math.random()-.5)*m,(Math.random()-.5)*m);}
  for(let y=-20;y<DH+20;y+=40){dx.fillStyle=Math.round(y/40)%2?COL.grass2:COL.grass;dx.fillRect(-20,y,DW+40,40);}
  dx.strokeStyle="rgba(255,255,255,.9)";dx.lineWidth=3;rr(10,10,DW-20,DH-20,14);dx.stroke();
  dx.beginPath();dx.moveTo(10,DH/2);dx.lineTo(DW-10,DH/2);dx.stroke();
  dx.beginPath();dx.arc(DW/2,DH/2,44,0,Math.PI*2);dx.stroke();
  D.stars.forEach(st=>sprite(st.x,st.y+Math.sin(D.clock*3+st.ph)*2*SZ(),()=>star(0,0,10)));
  if(D.bolt&&!(D.bolt.life<1.5&&Math.floor(D.clock*8)%2)){sprite(D.bolt.x,D.bolt.y,()=>{circ(0,0,12,"#fff",COL.sun,2.5);dx.fillStyle=COL.sun;dx.beginPath();dx.moveTo(2,-9);dx.lineTo(-5,1);dx.lineTo(0,1);dx.lineTo(-2,9);dx.lineTo(5,-1);dx.lineTo(0,-1);dx.closePath();dx.fill();});}
  D.foes.forEach(drawFoe);
  if(D.p)drawPlayer(D.p);
  D.pops.forEach(drawPop);
  if(D.joy&&D.p)circ(D.p.x,D.p.y,D.p.r+7*SZ(),null,"rgba(255,255,255,.8)",2.5);
}

/* input */
function toLogical(e){const r=cv.getBoundingClientRect();return{x:(e.clientX-r.left)/r.width*DW,y:(e.clientY-r.top)/r.height*DH};}
// Touch: direct drag. The soldier moves exactly as far and as fast as the finger, the moment it moves.
cv.addEventListener("pointerdown",e=>{if(D.state!=="play")return;const q=toLogical(e);D.joy={x:q.x,y:q.y,id:e.pointerId};try{cv.setPointerCapture(e.pointerId)}catch(_){}e.preventDefault();});
cv.addEventListener("pointermove",e=>{
  const j=D.joy;if(!j||e.pointerId!==j.id||D.state!=="play"||!D.p)return;
  const q=toLogical(e),mx=q.x-j.x,my=q.y-j.y,p=D.p;j.x=q.x;j.y=q.y;
  p.x=clamp(p.x+mx,14+p.r,DW-14-p.r);p.y=clamp(p.y+my,14+p.r,DH-14-p.r);
  if(Math.abs(mx)+Math.abs(my)>0.5)p.face=Math.atan2(my,mx);
  e.preventDefault();
});
["pointerup","pointercancel","lostpointercapture"].forEach(t=>cv.addEventListener(t,e=>{if(D.joy&&e.pointerId===D.joy.id)D.joy=null;}));
const KEYMAP={ArrowLeft:"l",a:"l",A:"l",ArrowRight:"r",d:"r",D:"r",ArrowUp:"u",w:"u",W:"u",ArrowDown:"d",s:"d",S:"d"};
function dodgeActive(){return !$("tabGames").hidden&&!$("gameDodge").hidden;}
window.addEventListener("keydown",e=>{
  if(!dodgeActive()||(e.target.matches&&e.target.matches("input,select,textarea")))return;
  const k=KEYMAP[e.key];if(k){D.keys[k]=true;if(D.state==="play")e.preventDefault();}
  if(e.key==="p"||e.key==="P"){if(D.state==="play")dodgePause();else if(D.state==="paused")resume();}
});
window.addEventListener("keyup",e=>{const k=KEYMAP[e.key];if(k)D.keys[k]=false;});
document.addEventListener("visibilitychange",()=>{if(document.hidden)dodgePause();});
/* rotation: a portrait field (360x480) when the screen is tall, a landscape field (480x360) when it's wide */
function isLandscape(){
  try{if(screen.orientation&&screen.orientation.type)return screen.orientation.type.indexOf("landscape")===0;}catch(e){}
  return innerWidth>innerHeight;
}
function applyOrient(){
  const land=isLandscape();
  if(land===isLand)return;
  const ow=DW,oh=DH;isLand=land;DW=land?480:360;DH=land?360:480;
  $("dShell").classList.toggle("land",land);
  const fx=DW/ow,fy=DH/oh,m=o=>{if(o){o.x*=fx;o.y*=fy;}};
  m(D.p);D.foes.forEach(m);D.stars.forEach(m);m(D.bolt);D.pops.forEach(q=>{if(!q.f)m(q);});
  if(D.p)D.p.inv=Math.max(D.p.inv,1);
  D.joy=null;
  requestAnimationFrame(()=>{sizeCanvas();draw();});
}
window.addEventListener("resize",applyOrient);
window.addEventListener("orientationchange",()=>setTimeout(applyOrient,150));
try{if(screen.orientation&&screen.orientation.addEventListener)screen.orientation.addEventListener("change",()=>setTimeout(applyOrient,50));}catch(e){}

/* full screen (fills the app's own view; works on phones and in the app) */
function setFull(on){
  const sh=$("dShell");if(sh.classList.contains("full")===on)return;
  sh.classList.toggle("full",on);
  try{document.body.style.overflow=on?"hidden":"";}catch(e){}
  $("dFull").querySelector("span").textContent=on?"Exit full screen":"Full screen";
  requestAnimationFrame(()=>{sizeCanvas();draw();});
}
$("dFull").addEventListener("click",()=>setFull(!$("dShell").classList.contains("full")));
window.addEventListener("keydown",e=>{if(e.key==="Escape"&&$("dShell").classList.contains("full"))setFull(false);});
const coarse=window.matchMedia&&matchMedia("(pointer: coarse)").matches;
$("dOverlay").addEventListener("click",e=>{const b=e.target.closest("button[data-act]");if(!b)return;const a=b.dataset.act;
  if((a==="start"||a==="again")&&Acc.profile&&coarse)setFull(true);
  if(a==="start"||a==="again"){if(Acc.profile)newRun();else idleOverlay();}
  else if(a==="next")startLevel(D.level+1);
  else if(a==="resume")resume();
  else if(a==="signin")showTab("account");});
if(window.ResizeObserver)new ResizeObserver(()=>{sizeCanvas();draw();}).observe(cv);
window.addEventListener("resize",()=>{sizeCanvas();draw();});

/* accounts + high scores */
const Acc={ready:false,uid:null,username:"",email:"",db:null,profile:null,boardUnsub:null};
const BRANCHES=["Army","Navy","Air Force","Marine Corps","Coast Guard","Space Force","National Guard","Reserve","Civilian supporter"];
async function initAccounts(){
  const who=BE?await BE.auth.current().catch(()=>null):null;
  const db=BE?BE.db:null;
  Acc.db=db;Acc.uid=who?who.uid:null;Acc.username=who?who.username:"";Acc.email=who?who.email:"";
  if(Acc.uid){
    let p=null;
    if(db){try{const s=await db.doc("data/users/"+Acc.uid+"/profile").get();if(s.exists)p={...s.data()};}catch(e){}}
    if(!p){try{const l=JSON.parse(localStorage.getItem("road100dodge:"+Acc.uid));if(l&&l.callsign)p=l;}catch(e){}}
    Acc.profile=p;
  }
  Acc.ready=true;fbPrefill();renderAccount();idleOverlay();subscribeBoard();startVault();renderAcctTab(true);
}
function idleOverlay(){
  if(D.state==="play"||D.state==="paused"||D.state==="between")return;
  if(!Acc.ready){overlay(`<h3>Dodge the Drill</h3><p>Checking your sign-in…</p>`);return;}
  if(!Acc.uid){D.state="locked";overlay(`<h3>Sign in to play</h3><p>Sign in or create a free Road to 100 account to play and post your scores.</p><button class="add" data-act="signin">Sign in</button>`);return;}
  if(!Acc.profile){D.state="locked";overlay(`<h3>Create your account</h3><p>Pick a callsign and branch above to create your player account, then you're ready to roll.</p>`);return;}
  D.state="ready";
  overlay(`<h3>Ready, ${esc(Acc.profile.callsign)}?</h3><p><b style="color:var(--ink)">${LEVELS[0].title}</b><br>${LEVELS[0].text}</p><button class="add" data-act="start">Start game</button>`);
}
function renderAccount(edit){
  const box=$("dAccount");
  if(!Acc.uid){box.innerHTML=`<div class="acct-card signed"><div><b>Sign in to play</b><p class="hint">Use your Road to 100 username and password, or create an account.</p></div><button class="replay" type="button" id="dSignIn">Sign in</button></div>`;$("dSignIn").addEventListener("click",()=>showTab("account"));return;}
  const p=Acc.profile;
  if(p&&!edit){
    box.innerHTML=`<div class="acct-card signed"><div><div class="cs"></div><div class="hint">${esc(p.branch)} · Best score ${p.best||0}</div></div><button class="replay" id="dEdit" type="button">Edit account</button></div>`;
    box.querySelector(".cs").textContent=p.callsign;
    $("dEdit").addEventListener("click",()=>renderAccount(true));return;
  }
  box.innerHTML=`<form class="acct-card" id="dForm"><b>${p?"Edit your player account":"Create your player account"}</b>
    <div class="acct-row"><label class="field" for="dCall">Callsign</label><input id="dCall" type="text" maxlength="16" autocomplete="nickname" placeholder="e.g. Ghost Rider" required></div>
    <div class="acct-row"><label class="field" for="dBranch">Branch</label><select id="dBranch">${BRANCHES.map(b=>`<option>${b}</option>`).join("")}</select></div>
    <button class="add" type="submit">${p?"Save changes":"Create account"}</button><p class="hint" id="dFormMsg"></p></form>`;
  if(p){$("dCall").value=p.callsign;$("dBranch").value=p.branch;}
  $("dForm").addEventListener("submit",async e=>{
    e.preventDefault();
    const cs=$("dCall").value.trim().replace(/\s+/g," "),br=$("dBranch").value;
    if(!/^[A-Za-z0-9 _.'-]{2,16}$/.test(cs)){$("dFormMsg").textContent="Use 2 to 16 letters, numbers, spaces, dots, dashes or underscores.";return;}
    const np={...(Acc.profile||{best:0,bestLevel:0,won:false,createdAt:Date.now()}),callsign:cs,branch:br};
    $("dFormMsg").textContent="Saving…";
    await saveProfile(np);
    if(np.best>0)await writeScore(np);
    renderAccount();idleOverlay();renderBoard(lastBoard);renderAcctTab(true);
  });
}
async function saveProfile(p){
  Acc.profile=p;
  try{localStorage.setItem("road100dodge:"+Acc.uid,JSON.stringify(p))}catch(e){}
  if(Acc.db){try{await Acc.db.doc("data/users/"+Acc.uid+"/profile").set(p);}catch(e){}}
}
async function writeScore(p){
  if(!Acc.db)return false;
  try{await Acc.db.doc("scores/"+Acc.uid).set({callsign:p.callsign,branch:p.branch,best:p.best,level:p.bestLevel,won:!!p.won,at:Date.now()});return true;}
  catch(e){return false;}
}
async function postScore(score,level,won){
  const msg=()=>$("dPostMsg");
  const p=Acc.profile;if(!p){if(msg())msg().textContent="";return;}
  if(score<=(p.best||0)){if(msg())msg().textContent=`Your best is still ${p.best}.`;return;}
  const np={...p,best:score,bestLevel:level,won};
  await saveProfile(np);
  const ok=await writeScore(np);
  renderAccount();
  if(msg())msg().textContent=ok?"New personal best! It's on the high score board.":"New personal best! It's saved to your profile, but the high score board couldn't be reached. It'll post with your next best.";
  if(!ok)renderBoard(lastBoard);
}
let lastBoard=null;
function subscribeBoard(){
  if(!Acc.db){$("dBoard").innerHTML=`<li><span class="rk">–</span><span class="who">The high score board isn't available here.</span><span></span></li>`;return;}
  if(Acc.boardUnsub)return;
  Acc.boardUnsub=Acc.db.collection("scores").orderBy("best","desc").limit(10).onSnapshot(s=>{lastBoard=s.docs;renderBoard(s.docs);},()=>{$("dBoardNote").textContent="The high score board stopped updating. Reopen the page to refresh it.";});
}
function renderBoard(docs){
  const b=$("dBoard");if(!docs)return;
  const rows=docs.map(d=>({id:d.id,...d.data()})).filter(r=>r.best>0);
  if(!rows.length){b.innerHTML=`<li><span class="rk">–</span><span class="who">No scores yet. Be the first on the board!</span><span></span></li>`;return;}
  b.innerHTML=rows.map((r,i)=>`<li class="${r.id===Acc.uid?"me":""}"><span class="rk">${i+1}</span><span class="who">${esc(String(r.callsign||"Player"))}${r.id===Acc.uid?'<span class="tag">You</span>':""}<span class="meta">${esc(String(r.branch||""))} · ${r.won?"Graduated":"Reached level "+(+r.level||1)}</span></span><span class="pts">${Math.round(+r.best||0)}</span></li>`).join("");
}

/* game picker */
let curGame="dodge";
try{curGame=localStorage.getItem("road100game")||"dodge"}catch(e){}
function showGame(n){
  curGame=n;$("gameDodge").hidden=n!=="dodge";$("gameCombine").hidden=n!=="combine";
  document.querySelectorAll(".gpick button").forEach(b=>b.setAttribute("aria-pressed",b.dataset.game===n));
  if(n!=="dodge"){dodgePause();setFull(false);}
  try{localStorage.setItem("road100game",n)}catch(e){}
}
document.querySelectorAll(".gpick button").forEach(b=>b.addEventListener("click",()=>showGame(b.dataset.game)));
readCols();applyOrient();setupLevel(0);D.p.inv=0;showGame(curGame);hud();setSize(dSize);

/* ---------- appointments + claims (private to each signed-in person) ---------- */
const CLAIM_TYPES={
  "Disability compensation (new claim)":COMP_STEPS,
  "Claim for increase":COMP_STEPS,
  "Supplemental Claim":["Received","In review","Decided"],
  "Higher-Level Review":["Received","In review","Decided"],
  "Board Appeal":["Received","Waiting for a judge","Judge reviewing","Decided"],
  "Other":["Received","In review","Decided"]
};
const MON=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"],DOW=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
const Vault={mode:"pending",reason:"",appts:[],claims:[],unsub:[],pct:{}};
const VKEY="road100vault";
const newId=p=>p+Date.now().toString(36)+Math.random().toString(36).slice(2,7);
function todayISO(){const d=new Date();return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");}
function parseISO(iso){const [y,m,d]=String(iso||"").split("-").map(Number);return new Date(y||1970,(m||1)-1,d||1);}
function daysUntil(iso){const t=new Date();t.setHours(0,0,0,0);return Math.round((parseISO(iso)-t)/86400000);}
function fmtDate(iso){const d=parseISO(iso);return DOW[d.getDay()]+", "+MON[d.getMonth()]+" "+d.getDate()+(d.getFullYear()!==new Date().getFullYear()?", "+d.getFullYear():"");}
function fmtTime(hm){if(!hm)return "";const [h,m]=hm.split(":").map(Number);return ((h%12)||12)+":"+String(m).padStart(2,"0")+(h>=12?" PM":" AM");}
function vLocalLoad(){try{const l=JSON.parse(localStorage.getItem(VKEY));return l&&typeof l==="object"?l:{};}catch(e){return {};}}
function vLocalSave(){try{localStorage.setItem(VKEY,JSON.stringify({appts:Vault.appts,claims:Vault.claims}))}catch(e){}}
function vCol(n){return Acc.db.doc("data/users/"+Acc.uid+"/vault").collection(n);}
function useLocal(reason){
  Vault.mode="local";Vault.reason=reason;
  Vault.unsub.forEach(u=>{try{u()}catch(e){}});Vault.unsub=[];
  if(reason==="refused")vLocalSave();
  else{const l=vLocalLoad();Vault.appts=Array.isArray(l.appts)?l.appts:[];Vault.claims=Array.isArray(l.claims)?l.claims:[];}
}
function startVault(){
  if(Acc.uid&&Acc.db){
    Vault.mode="account";
    ["appts","claims"].forEach(n=>{
      Vault.unsub.push(vCol(n).onSnapshot(s=>{if(Vault.mode!=="account")return;Vault[n]=s.docs.map(d=>({...d.data(),id:d.id}));renderVault();},()=>{}));
    });
  }else useLocal(Acc.uid?"nodb":"signedout");
  renderVault();
}
async function vPut(n,item){
  const arr=Vault[n],i=arr.findIndex(x=>x.id===item.id);if(i>=0)arr[i]=item;else arr.push(item);
  renderVault();
  if(Vault.mode==="account"){try{const {id,...body}=item;await vCol(n).doc(id).set(body);}catch(e){useLocal("refused");renderVault();}}
  else vLocalSave();
}
async function vDel(n,id){
  Vault[n]=Vault[n].filter(x=>x.id!==id);renderVault();
  if(Vault.mode==="account"){try{await vCol(n).doc(id).delete();}catch(e){useLocal("refused");renderVault();}}
  else vLocalSave();
}
function renderSaveBars(){
  let cls="savebar",txt;
  if(Vault.mode==="pending"){cls+=" pending";txt="Checking where your data is saved…";}
  else if(Vault.mode==="account")txt="Saved to your account. Only you can see it.";
  else{cls+=" local";txt=Vault.reason==="signedout"?"Saved on this device only. Sign in to keep it in your account and on all your devices.":"Saved on this device only. Your account couldn't be reached, so changes are kept here for now.";}
  ["apSave","clSave"].forEach(id=>{const el=$(id);el.className=cls;el.innerHTML=`<i></i><span>${txt}</span>`;});
}
function renderVault(){renderSaveBars();renderAppts();renderClaims();renderAcctTab();renderAlerts();}
function armDelete(btn,go){
  if(btn.classList.contains("armed")){btn.classList.remove("armed");btn.textContent=btn.dataset.label||"Delete";go();return;}
  btn.dataset.label=btn.textContent;btn.classList.add("armed");btn.textContent="Tap again to confirm";
  setTimeout(()=>{if(btn.isConnected&&btn.classList.contains("armed")){btn.classList.remove("armed");btn.textContent=btn.dataset.label;}},3000);
}

/* appointments */
function apPill(a){
  if(a.status==="done")return `<span class="pill done">Done</span>`;
  if(a.status==="canceled")return `<span class="pill cancel">Canceled</span>`;
  const n=daysUntil(a.date);
  if(n<0)return `<span class="pill">Past</span>`;
  if(n===0)return `<span class="pill today">Today</span>`;
  if(n===1)return `<span class="pill soon">Tomorrow</span>`;
  return `<span class="pill${n<=7?" soon":""}">In ${n} days</span>`;
}
function apItem(a,upcoming){
  const d=parseISO(a.date);
  const cp=upcoming&&a.type==="C&P exam"?`<div class="tip"><b>C&amp;P exam tip:</b> bring a list of your symptoms and how they affect work and daily life. If you can't make it, call to reschedule. Missing the exam without a good reason can delay your claim or lead to a denial.</div>`:"";
  return `<article class="item" data-id="${esc(a.id)}">
    <div class="datebox"><div class="m">${MON[d.getMonth()]}</div><div class="d">${d.getDate()}</div></div>
    <div style="min-width:0">
      ${apPill(a)}
      <h3>${esc(a.type||"Appointment")}</h3>
      <div class="sub">${fmtDate(a.date)}${a.time?" · "+fmtTime(a.time):""}${a.place?" · "+esc(a.place):""}</div>
      ${a.notes?`<div class="sub note">${esc(a.notes)}</div>`:""}
      ${upcoming?`<div class="remind${remindOf(a)>=0?" on":""}">${BELL}${remindOf(a)>=0?"Reminder "+REMIND_LABEL[remindOf(a)].toLowerCase():"No reminder set"}</div>`:""}
      ${cp}
      <div class="actions"><button type="button" data-a="edit">Edit</button>${upcoming?`<button type="button" data-a="done">Mark done</button><button type="button" data-a="cancel">Canceled</button><a href="${esc(gcalLink(a))}" target="_blank" rel="noopener">Google Calendar</a><a href="${esc(outlookLink(a))}" target="_blank" rel="noopener">Outlook</a>`:""}<button type="button" data-a="del" class="danger">Delete</button></div>
    </div></article>`;
}
function renderAppts(){
  const all=Vault.appts.slice().sort((a,b)=>((a.date||"")+(a.time||"")).localeCompare((b.date||"")+(b.time||"")));
  const up=all.filter(a=>a.status!=="done"&&a.status!=="canceled"&&daysUntil(a.date)>=0);
  const past=all.filter(a=>!up.includes(a)).reverse();
  if(Vault.mode==="pending"){$("apList").innerHTML=`<div class="empty">Loading your appointments…</div>`;return;}
  $("apList").innerHTML=up.length?up.map(a=>apItem(a,true)).join(""):`<div class="empty">No upcoming appointments yet. Tap <b>Add appointment</b> to add your first one.</div>`;
  $("apPastSec").hidden=!past.length;$("apPastSum").textContent=`Past and canceled (${past.length})`;
  $("apPast").innerHTML=past.map(a=>apItem(a,false)).join("");
  const nx=up[0],box=$("apNext");
  if(nx){const n=daysUntil(nx.date);box.innerHTML=`<div class="eyebrow">Next appointment</div><div class="cs" style="font-family:var(--display);font-weight:800;font-size:1.3rem">${esc(nx.type)}</div><p class="hint">${fmtDate(nx.date)}${nx.time?" at "+fmtTime(nx.time):""} · ${n===0?"today":n===1?"tomorrow":"in "+n+" days"}${up.length>1?` · ${up.length-1} more coming up`:""}</p>`;}
  else box.innerHTML=`<div class="eyebrow">Next appointment</div><p class="hint">Nothing scheduled yet.</p>`;
}
function openApForm(a){
  const f=$("apForm");f.hidden=false;f.dataset.edit=a?a.id:"";
  $("apFormTitle").textContent=a?"Edit appointment":"New appointment";
  $("apDate").value=a?a.date:"";$("apTime").value=a?(a.time||""):"";$("apType").value=a?a.type:"C&P exam";
  $("apPlace").value=a?(a.place||""):"";$("apNotes").value=a?(a.notes||""):"";$("apMsg").textContent="";
  $("apRemind").value=String(a?remindOf(a):1440);
  f.scrollIntoView({behavior:reduce?"auto":"smooth",block:"start"});$("apDate").focus({preventScroll:true});
}
$("apAddBtn").addEventListener("click",()=>openApForm(null));
$("apCancel").addEventListener("click",()=>{$("apForm").hidden=true;});
$("apForm").addEventListener("submit",e=>{
  e.preventDefault();
  if(!$("apDate").value){$("apMsg").textContent="Pick a date for the appointment.";return;}
  const id=$("apForm").dataset.edit,old=Vault.appts.find(x=>x.id===id);
  const item={id:old?old.id:newId("a"),date:$("apDate").value,time:$("apTime").value,type:$("apType").value,place:$("apPlace").value.trim(),notes:$("apNotes").value.trim(),remind:+$("apRemind").value,alerted:old?(old.alerted||0):0,status:old?old.status:"scheduled",createdAt:old?old.createdAt:Date.now(),updatedAt:Date.now()};
  vPut("appts",item);$("apForm").hidden=true;
});
function apAction(e){
  const b=e.target.closest("button[data-a]");if(!b)return;
  const id=b.closest("article").dataset.id,a=Vault.appts.find(x=>x.id===id);if(!a)return;
  const act=b.dataset.a;
  if(act==="edit")openApForm(a);
  else if(act==="done")vPut("appts",{...a,status:"done",updatedAt:Date.now()});
  else if(act==="cancel")vPut("appts",{...a,status:"canceled",updatedAt:Date.now()});
  else if(act==="del")armDelete(b,()=>vDel("appts",id));
}
$("apList").addEventListener("click",apAction);$("apPast").addEventListener("click",apAction);

/* appointment reminders */
const BELL=`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/></svg>`;
const REMIND_LABEL={"-1":"No reminder","0":"At the time of the appointment","30":"30 minutes before","60":"1 hour before","120":"2 hours before","1440":"1 day before","2880":"2 days before","10080":"1 week before"};
const pad2=n=>String(n).padStart(2,"0");
function remindOf(a){const r=a.remind==null?-1:+a.remind;return REMIND_LABEL[r]!=null?r:-1;}
function apStart(a){const d=parseISO(a.date);if(a.time){const [h,m]=a.time.split(":").map(Number);d.setHours(h||0,m||0,0,0);}else d.setHours(9,0,0,0);return d;}
function alertAt(a){const r=remindOf(a);return r<0?null:apStart(a).getTime()-r*60000;}
function dueAlerts(){
  const now=Date.now();
  return Vault.appts.filter(a=>{
    if(a.status==="done"||a.status==="canceled")return false;
    const t=alertAt(a);if(t==null)return false;
    return now>=t&&now<apStart(a).getTime()+3600000&&a.alerted!==t;
  }).sort((x,y)=>apStart(x)-apStart(y));
}
const shownAlerts=new Set();
let audioCtx=null;
document.addEventListener("pointerdown",()=>{if(!audioCtx){try{audioCtx=new (window.AudioContext||window.webkitAudioContext)();}catch(e){}}},{once:true});
function chime(){
  if(!audioCtx)return;
  try{const t=audioCtx.currentTime;[880,1175,1568].forEach((f,i)=>{const o=audioCtx.createOscillator(),g=audioCtx.createGain(),s=t+i*0.16;o.type="sine";o.frequency.value=f;g.gain.setValueAtTime(0.0001,s);g.gain.exponentialRampToValueAtTime(0.22,s+0.02);g.gain.exponentialRampToValueAtTime(0.0001,s+0.6);o.connect(g);g.connect(audioCtx.destination);o.start(s);o.stop(s+0.65);});}catch(e){}
}
function renderAlerts(){
  const box=$("alertStack"),due=dueAlerts();
  box.hidden=!due.length;
  box.innerHTML=due.map(a=>{
    const n=daysUntil(a.date),started=Date.now()>=apStart(a).getTime();
    const when=started?"happening now":n===0?"today":n===1?"tomorrow":"on "+fmtDate(a.date);
    return `<div class="alert" data-id="${esc(a.id)}">${BELL}<div class="txt"><b>Reminder: ${esc(a.type||"Appointment")}</b><span class="hint">${when}${a.time&&!started?" at "+fmtTime(a.time):""}${a.place?" · "+esc(a.place):""}</span></div><div class="btns"><button class="ghost" type="button" data-al="view">View</button><button class="add" type="button" data-al="ok">Got it</button></div></div>`;
  }).join("");
  const fresh=due.filter(a=>!shownAlerts.has(a.id+":"+alertAt(a)));
  if(fresh.length){fresh.forEach(a=>shownAlerts.add(a.id+":"+alertAt(a)));chime();try{if(navigator.vibrate)navigator.vibrate([160,90,160]);}catch(e){}}
  document.title=(due.length?"("+due.length+") ":"")+"Road to 100";
}
$("alertStack").addEventListener("click",e=>{
  const b=e.target.closest("button[data-al]");if(!b)return;
  const id=b.closest(".alert").dataset.id,a=Vault.appts.find(x=>x.id===id);if(!a)return;
  if(b.dataset.al==="ok")vPut("appts",{...a,alerted:alertAt(a)});
  else{showTab("appts");const el=document.querySelector(`#apList article[data-id="${CSS.escape(id)}"]`);if(el)el.scrollIntoView({behavior:reduce?"auto":"smooth",block:"center"});}
});
setInterval(renderAlerts,30000);
document.addEventListener("visibilitychange",()=>{if(!document.hidden)renderAlerts();});
function gcalLink(a){
  const s=apStart(a),e=new Date(s.getTime()+3600000),st=d=>d.getFullYear()+pad2(d.getMonth()+1)+pad2(d.getDate())+"T"+pad2(d.getHours())+pad2(d.getMinutes())+"00";
  let dates;
  if(a.time)dates=st(s)+"/"+st(e);
  else{const d0=parseISO(a.date),d1=new Date(d0);d1.setDate(d1.getDate()+1);const ds=d=>d.getFullYear()+pad2(d.getMonth()+1)+pad2(d.getDate());dates=ds(d0)+"/"+ds(d1);}
  const q=new URLSearchParams({action:"TEMPLATE",text:"VA: "+(a.type||"Appointment"),dates,details:"Added from Road to 100.",location:a.place||""});
  try{const tz=Intl.DateTimeFormat().resolvedOptions().timeZone;if(tz&&a.time)q.set("ctz",tz);}catch(e){}
  return "https://calendar.google.com/calendar/render?"+q.toString();
}
function outlookLink(a){
  const s=apStart(a),e=new Date(s.getTime()+3600000);
  const iso=d=>{const off=-d.getTimezoneOffset(),ab=Math.abs(off);return d.getFullYear()+"-"+pad2(d.getMonth()+1)+"-"+pad2(d.getDate())+"T"+pad2(d.getHours())+":"+pad2(d.getMinutes())+":00"+(off>=0?"+":"-")+pad2(Math.floor(ab/60))+":"+pad2(ab%60);};
  const q=new URLSearchParams({path:"/calendar/action/compose",rru:"addevent",subject:"VA: "+(a.type||"Appointment"),startdt:iso(s),enddt:iso(e),body:"Added from Road to 100.",location:a.place||""});
  if(!a.time)q.set("allday","true");
  return "https://outlook.live.com/calendar/0/deeplink/compose?"+q.toString();
}

/* claims */
function stepsFor(c){return CLAIM_TYPES[c.type]||CLAIM_TYPES.Other;}
function claimItem(c){
  const steps=stepsFor(c),n=steps.length,s=clamp(+c.step||1,1,n),decided=s===n;
  const ago=Math.max(0,-daysUntil(c.submitted)),pct=(s-1)/(n-1)*100;
  const hist=(c.history||[]).slice(-6).reverse();
  const added=(c.added||[]).map(g=>`${esc(g.name)} ${g.rating}%`).join(", ");
  const firstCond=String(c.conds||"").split(",")[0].trim();
  return `<article class="item claim" data-id="${esc(c.id)}">
    <div>
      <span class="pill ${decided?"done":"soon"}">${decided?"Decided":"Step "+s+" of "+n}</span>
      <h3>${esc(c.type)}</h3>
      <div class="sub">Submitted ${fmtDate(c.submitted)} · ${ago===0?"today":ago===1?"1 day ago":ago+" days ago"}${c.conds?" · "+esc(c.conds):""}</div>
    </div>
    <div class="now">Now: ${esc(steps[s-1])}</div>
    <div class="steps" style="--n:${n}" role="group" aria-label="Claim status steps">${steps.map((l,i)=>`<button type="button" data-step="${i+1}" class="${i+1<s?"done":""}${i+1===s?" cur":""}" aria-label="Set status to step ${i+1}: ${l}" aria-pressed="${i+1===s}"><span class="dot">${i+1<s?"✓":i+1}</span><span class="lbl">${l}</span></button>`).join("")}</div>
    <div class="track2"><span data-w="${pct.toFixed(1)}" style="width:${(Vault.pct[c.id]??0).toFixed(1)}%"></span></div>
    ${c.notes?`<div class="sub note">${esc(c.notes)}</div>`:""}
    ${decided?`<div class="grant"><label class="fld">Condition granted<input type="text" class="gName" maxlength="40" value="${esc(firstCond)}" placeholder="Condition name"></label><label class="fld">Rating<select class="gRate">${RATINGS.filter(r=>r>0).map(r=>`<option value="${r}">${r}%</option>`).join("")}</select></label><button class="add" type="button" data-a="grant">Add to Tracker</button></div>`:""}
    ${added?`<div class="added">Added to your Tracker: ${added}</div>`:""}
    ${hist.length?`<details><summary>Status history</summary><ul class="history">${hist.map(h=>`<li>${fmtDate(h.at)}: ${esc(steps[clamp(h.step,1,n)-1])}</li>`).join("")}</ul></details>`:""}
    <div class="actions"><button type="button" data-a="edit">Edit</button><button type="button" data-a="del" class="danger">Delete</button></div>
  </article>`;
}
function renderClaims(){
  if(Vault.mode==="pending"){$("clList").innerHTML=`<div class="empty">Loading your claims…</div>`;return;}
  const isDone=c=>clamp(+c.step||1,1,stepsFor(c).length)===stepsFor(c).length;
  const list=Vault.claims.slice().sort((a,b)=>(isDone(a)-isDone(b))||String(b.submitted).localeCompare(String(a.submitted)));
  $("clList").innerHTML=list.length?list.map(claimItem).join(""):`<div class="empty">No claims logged yet. Tap <b>Add a claim</b> after you submit one to VA.</div>`;
  requestAnimationFrame(()=>requestAnimationFrame(()=>$("clList").querySelectorAll(".claim").forEach(el=>{const sp=el.querySelector(".track2 span");sp.style.width=sp.dataset.w+"%";Vault.pct[el.dataset.id]=+sp.dataset.w;})));
  const active=list.filter(c=>!isDone(c)),box=$("clSummary");
  if(!list.length){box.innerHTML=`<div class="eyebrow">Your claims</div><p class="hint">No claims logged yet.</p>`;return;}
  const latest=active.slice().sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0))[0];
  box.innerHTML=`<div class="eyebrow">Your claims</div><div style="font-family:var(--display);font-weight:800;font-size:1.3rem">${active.length} in progress · ${list.length-active.length} decided</div>${latest?`<p class="hint">Latest: ${esc(latest.type)} is at step ${clamp(+latest.step||1,1,stepsFor(latest).length)} of ${stepsFor(latest).length}, ${esc(stepsFor(latest)[clamp(+latest.step||1,1,stepsFor(latest).length)-1])}.</p>`:""}`;
}
function fillClaimSteps(type,sel){$("clStep").innerHTML=(CLAIM_TYPES[type]||CLAIM_TYPES.Other).map((l,i)=>`<option value="${i+1}">${i+1}. ${l}</option>`).join("");$("clStep").value=String(sel||1);}
$("clType").innerHTML=Object.keys(CLAIM_TYPES).map(t=>`<option>${t}</option>`).join("");
$("clType").addEventListener("change",()=>fillClaimSteps($("clType").value,1));
function openClForm(c){
  const f=$("clForm");f.hidden=false;f.dataset.edit=c?c.id:"";
  $("clFormTitle").textContent=c?"Edit claim":"New claim";
  $("clType").value=c?c.type:Object.keys(CLAIM_TYPES)[0];fillClaimSteps($("clType").value,c?c.step:1);
  $("clDate").value=c?c.submitted:todayISO();$("clConds").value=c?(c.conds||""):"";$("clNotes").value=c?(c.notes||""):"";$("clMsg").textContent="";
  f.scrollIntoView({behavior:reduce?"auto":"smooth",block:"start"});$("clType").focus({preventScroll:true});
}
$("clAddBtn").addEventListener("click",()=>openClForm(null));
$("clCancel").addEventListener("click",()=>{$("clForm").hidden=true;});
$("clForm").addEventListener("submit",e=>{
  e.preventDefault();
  if(!$("clDate").value){$("clMsg").textContent="Enter the date you submitted the claim.";return;}
  const id=$("clForm").dataset.edit,old=Vault.claims.find(x=>x.id===id),step=+$("clStep").value||1;
  const history=old?(old.history||[]).slice():[];
  if(!old||old.step!==step)history.push({step,at:todayISO()});
  vPut("claims",{id:old?old.id:newId("c"),type:$("clType").value,submitted:$("clDate").value,step,conds:$("clConds").value.trim(),notes:$("clNotes").value.trim(),history,added:old?(old.added||[]):[],createdAt:old?old.createdAt:Date.now(),updatedAt:Date.now()});
  $("clForm").hidden=true;
});
$("clList").addEventListener("click",e=>{
  const art=e.target.closest("article.claim");if(!art)return;
  const c=Vault.claims.find(x=>x.id===art.dataset.id);if(!c)return;
  const sb=e.target.closest("button[data-step]");
  if(sb){const step=+sb.dataset.step;if(step!==+c.step){vPut("claims",{...c,step,history:(c.history||[]).concat({step,at:todayISO()}),updatedAt:Date.now()});if(step===stepsFor(c).length)confetti();}return;}
  const b=e.target.closest("button[data-a]");if(!b)return;
  if(b.dataset.a==="edit")openClForm(c);
  else if(b.dataset.a==="del")armDelete(b,()=>vDel("claims",c.id));
  else if(b.dataset.a==="grant"){
    const name=art.querySelector(".gName").value.trim()||"Condition",rating=+art.querySelector(".gRate").value;
    if(state.isExample){state.conds=[];}
    state.conds.push({id:++uid,name,rating,bilat:false});touched();update(true);
    vPut("claims",{...c,added:(c.added||[]).concat({name,rating}),updatedAt:Date.now()});
  }
});
/* ---------- account ---------- */
$("acBranch").innerHTML=BRANCHES.map(b=>`<option>${b}</option>`).join("");
let acFormDirty=false;
["acCall","acBranch","acService"].forEach(id=>$(id).addEventListener("input",()=>{acFormDirty=true;}));
function initials(s){const w=String(s||"").trim().split(/\s+/).filter(Boolean);return ((w[0]||"?")[0]+(w[1]?w[1][0]:"")).toUpperCase();}
function renderAcctTab(force){
  if(!force&&$("tabAccount").hidden)return;
  const res=calc(state.conds),p=Acc.profile,acctOK=!!(Acc.uid&&Acc.db);
  $("acRating").textContent=res.final+"%";
  $("acPay").textContent=money(myPay(res));
  const pend=Vault.mode==="pending";
  $("acAppts").textContent=pend?"–":Vault.appts.filter(a=>a.status!=="done"&&a.status!=="canceled"&&daysUntil(a.date)>=0).length;
  $("acClaims").textContent=pend?"–":Vault.claims.filter(c=>clamp(+c.step||1,1,stepsFor(c).length)<stepsFor(c).length).length;
  const st=$("acStatus");
  if(!Acc.ready)st.innerHTML=`<p class="hint">Checking your sign-in…</p>`;
  else if(!Acc.uid||recovering)renderAuthCard(st);
  else if(!p){let jc=false;try{jc=sessionStorage.getItem("road100created")==="1";if(jc)sessionStorage.removeItem("road100created")}catch(err){}st.innerHTML=(jc?`<div class="auth-done"><b>Account created — you're signed in!</b></div>`:"")+`<b>Signed in as ${esc(Acc.username||"you")}</b><p class="hint">Create your profile below to finish setting up your account.</p>`;}
  else{
    st.innerHTML=`<div class="who-row"><div class="avatar"></div><div style="min-width:0"><div class="cs" style="font-family:var(--display);font-weight:800;font-size:1.3rem"></div><div class="hint acsub"></div></div></div>`;
    st.querySelector(".avatar").textContent=initials(p.callsign);
    st.querySelector(".cs").textContent=p.callsign;
    st.querySelector(".acsub").textContent=[Acc.username?"@"+Acc.username:"",p.service,p.branch,"Best Dodge the Drill score "+(p.best||0)].filter(Boolean).join(" · ");
  }
  const dis=!Acc.uid;
  ["acCall","acBranch","acService","acSave"].forEach(id=>{$(id).disabled=dis;});
  if(!acFormDirty){$("acCall").value=p?p.callsign:(Acc.username||"").slice(0,16);$("acBranch").value=p?p.branch:BRANCHES[0];$("acService").value=p&&p.service?p.service:"Veteran";}
  if(dis)$("acMsg").textContent=Acc.ready?"Sign in to create a profile.":"";
  $("acSecSec").hidden=!Acc.uid;$("acWho").textContent=Acc.uid?"Signed in as "+(Acc.username||"you")+(Acc.email?" ("+Acc.email+")":"")+".":"";$("pwUser").value=Acc.email||"";
  $("acData").innerHTML=[
    [acctOK,"Profile and best score",acctOK?"Saved to your account. Your callsign, branch and best score show on the high score board.":"Saved on this device only."],
    [Vault.mode==="account","Appointments and claims",Vault.mode==="account"?"Saved to your account. Only you can see them.":pend?"Checking…":"Saved on this device only."],
    [false,"Ratings and pay settings","Saved in this browser on this device."]
  ].map(([ok,t,d])=>`<li><i class="${ok?"":"local"}"></i><div><b>${t}</b><span class="hint">${d}</span></div></li>`).join("");
  $("acDanger").querySelector('[data-x="board"]').hidden=!(acctOK&&p);
  $("acDanger").querySelector('[data-x="profile"]').hidden=!p;
  $("acDanger").querySelector('[data-x="account"]').hidden=!Acc.uid;
  $("acDanger").querySelector('[data-x="vault"]').hidden=!(Vault.appts.length||Vault.claims.length);
}
$("acForm").addEventListener("submit",async e=>{
  e.preventDefault();if(!Acc.uid)return;
  const cs=$("acCall").value.trim().replace(/\s+/g," ");
  if(!/^[A-Za-z0-9 _.'-]{2,16}$/.test(cs)){$("acMsg").textContent="Use 2 to 16 letters, numbers, spaces, dots, dashes or underscores.";return;}
  const np={...(Acc.profile||{best:0,bestLevel:0,won:false,createdAt:Date.now()}),callsign:cs,branch:$("acBranch").value,service:$("acService").value};
  $("acMsg").textContent="Saving…";
  await saveProfile(np);if(np.best>0)await writeScore(np);
  acFormDirty=false;$("acMsg").textContent="Profile saved.";
  renderAccount();idleOverlay();renderBoard(lastBoard);renderAcctTab(true);
});
$("acDanger").addEventListener("click",e=>{
  const b=e.target.closest("button[data-x]");if(!b)return;
  const x=b.dataset.x,msg=$("acDangerMsg");
  armDelete(b,async()=>{
    if(x==="board"){
      try{await Acc.db.doc("scores/"+Acc.uid).delete();msg.textContent="You're off the high score board. Your next personal best will put you back on.";}
      catch(err){msg.textContent="Couldn't remove your score. Try again in a moment.";}
    }else if(x==="vault"){
      for(const id of Vault.appts.map(i=>i.id))await vDel("appts",id);
      for(const id of Vault.claims.map(i=>i.id))await vDel("claims",id);
      msg.textContent="Your appointments and claims were deleted.";
    }else if(x==="profile"){
      if(Acc.db&&Acc.uid){try{await Acc.db.doc("data/users/"+Acc.uid+"/profile").delete();}catch(err){}try{await Acc.db.doc("scores/"+Acc.uid).delete();}catch(err){}}
      try{localStorage.removeItem("road100dodge:"+Acc.uid)}catch(err){}
      Acc.profile=null;acFormDirty=false;
      msg.textContent="Your player account was deleted. You can create a new profile any time.";
      if(D.state==="ready")D.state="locked";
      renderAccount();idleOverlay();renderBoard(lastBoard);
    }else if(x==="account"){
      msg.textContent="Deleting your account…";
      try{await BE.auth.deleteAccount();try{localStorage.removeItem("road100dodge:"+Acc.uid)}catch(err){}location.reload();return;}
      catch(err){msg.textContent=err.message;}
    }
    renderAcctTab(true);
  });
});

/* ---------- sign-in (email + password, with a unique username) ---------- */
// Modes: "in" sign in, "up" create account, "forgot" send a reset link, "recover" set a new password from that link.
let authMode=RECOVERY_LINK?"recover":"in",recovering=RECOVERY_LINK;
const AUTH_MODES={
  in:{go:"Sign in",fields:["email","pass"],hint:""},
  up:{go:"Create account",fields:["email","user","pass","pass2"],hint:`Your email is used to sign in and to reset your password. Your username (3 to 20 letters, numbers, dots, dashes or underscores) is your unique name in Road to 100. Use a password of at least ${PASSWORD_MIN} characters.`},
  forgot:{go:"Send reset link",fields:["email"],hint:"Enter the email you signed up with and we'll send you a link to set a new password."},
  recover:{go:"Save new password",fields:["pass","pass2"],hint:`Choose a new password of at least ${PASSWORD_MIN} characters.`}
};
function renderAuthCard(st){
  if(!BE){st.innerHTML=`<b>Accounts aren't set up yet</b><p class="hint">This copy of Road to 100 isn't connected to an account server, so everything is saved on this device only.</p>`;return;}
  if(st.querySelector("#authForm"))return;
  st.innerHTML=`<form class="auth-form" id="authForm" novalidate>
    <div class="authpick" role="group" aria-label="Sign in or create an account" id="auPick"><button type="button" data-mode="in">Sign in</button><button type="button" data-mode="up">Create account</button></div>
    <b id="auTitle" hidden></b>
    <label class="fld" data-f="email">Email<input type="email" id="auEmail" maxlength="254" autocomplete="email" autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="you@example.com"></label>
    <label class="fld" data-f="user">Username<input type="text" id="auUser" maxlength="20" autocomplete="nickname" autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="e.g. ghost_rider"></label>
    <label class="fld" data-f="pass"><span id="auPassLbl">Password</span><input type="password" id="auPass" autocomplete="current-password"></label>
    <label class="fld" data-f="pass2">Confirm password<input type="password" id="auPass2" autocomplete="new-password"></label>
    <p class="hint" id="auHint"></p>
    <button class="add" type="submit" id="auGo">Sign in</button>
    <p class="hint" id="auMsg" aria-live="polite"></p>
    <div class="form-actions"><button class="ghost" type="button" id="auForgot">Forgot password?</button><button class="ghost" type="button" id="auBack" hidden>Back to sign in</button></div>
  </form>`;
  st.querySelectorAll(".authpick button").forEach(b=>b.addEventListener("click",()=>setAuthMode(b.dataset.mode)));
  $("auForgot").addEventListener("click",()=>setAuthMode("forgot"));
  $("auBack").addEventListener("click",()=>setAuthMode("in"));
  setAuthMode(authMode);
  $("authForm").addEventListener("submit",async e=>{
    e.preventDefault();
    const email=normEmail($("auEmail").value),user=normUser($("auUser").value),pass=$("auPass").value,msg=$("auMsg"),go=$("auGo");
    msg.className="hint";
    const fail=t=>{msg.className="hint err";msg.textContent=t;go.disabled=false;};
    const note=t=>{msg.className="hint";msg.textContent=t;go.disabled=false;};
    const m=authMode;
    if(m!=="recover"&&!EMAIL_RE.test(email))return fail("Enter a valid email address.");
    if(m==="up"&&!USERNAME_RE.test(user))return fail("Use 3 to 20 letters, numbers, dots, dashes or underscores for your username.");
    if(m==="in"&&!pass)return fail("Enter your password.");
    if(m==="up"||m==="recover"){
      if(pass.length<PASSWORD_MIN)return fail(`Use at least ${PASSWORD_MIN} characters for your password.`);
      if(pass!==$("auPass2").value)return fail("The two passwords don't match.");
    }
    go.disabled=true;msg.textContent={in:"Signing in…",up:"Creating your account…",forgot:"Sending…",recover:"Saving…"}[m];
    try{
      if(m==="forgot"){await BE.auth.sendReset(email);return note("If there's an account for that email, a reset link is on its way. Check your inbox and spam folder.");}
      if(m==="up"){const r=await BE.auth.signUp(email,user,pass);if(r.needsConfirm){$("auPass").value="";$("auPass2").value="";setAuthMode("in");const m2=$("auMsg");m2.className="hint ok auth-done";m2.innerHTML="<b>Account created successfully!</b><br>We sent a confirmation link to "+esc(email)+". Open that email and click the link to confirm your account — check spam/junk if you don't see it — then come back and sign in.";$("auGo").disabled=false;return;}}
      else if(m==="in")await BE.auth.signIn(email,pass);
      else if(m==="recover"){await BE.auth.setNewPassword(pass);recovering=false;}
      if(m==="up")try{sessionStorage.setItem("road100created","1")}catch(err){}try{localStorage.setItem("road100tab","account")}catch(err){}
      location.replace(location.origin+location.pathname);
    }catch(err){fail(err.message);}
  });
}
function setAuthMode(m){
  authMode=m;const M=AUTH_MODES[m],f=$("authForm");if(!f)return;
  f.querySelectorAll("[data-f]").forEach(el=>{el.hidden=!M.fields.includes(el.dataset.f);});
  f.querySelectorAll(".authpick button").forEach(b=>b.setAttribute("aria-pressed",b.dataset.mode===m));
  $("auPick").hidden=m==="forgot"||m==="recover";
  const title={forgot:"Reset your password",recover:"Set a new password"}[m]||"";
  $("auTitle").textContent=title;$("auTitle").hidden=!title;
  $("auPassLbl").textContent=m==="recover"?"New password":"Password";
  $("auPass").autocomplete=m==="in"?"current-password":"new-password";
  $("auGo").textContent=M.go;$("auHint").textContent=M.hint;$("auMsg").textContent="";
  $("auForgot").hidden=m!=="in";$("auBack").hidden=m!=="forgot";
}
$("acSignOut").addEventListener("click",async()=>{try{await BE.auth.signOut();}catch(e){}location.reload();});
$("pwForm").addEventListener("submit",async e=>{
  e.preventDefault();const msg=$("pwMsg");
  if($("pwNew").value!==$("pwNew2").value){msg.textContent="The new passwords don't match.";return;}
  msg.textContent="Saving…";
  try{await BE.auth.changePassword(Acc.email,$("pwCur").value,$("pwNew").value);$("pwForm").reset();msg.textContent="Password changed.";}
  catch(err){msg.textContent=err.message;}
});
if(BE)BE.auth.onChange(ev=>{
  if(ev==="PASSWORD_RECOVERY"&&!recovering){recovering=true;authMode="recover";const st=$("acStatus");st.innerHTML="";showTab("account");renderAuthCard(st);}
  else if(ev==="SIGNED_OUT"&&Acc.uid)location.reload();
});

/* ---------- feedback ---------- */
function openFeedback(){showTab("account");requestAnimationFrame(()=>{$("feedback").scrollIntoView({behavior:reduce?"auto":"smooth",block:"start"});$("fbMsg").focus({preventScroll:true});});}
$("fbLink").addEventListener("click",e=>{e.preventDefault();openFeedback();});
if(CONTACT_EMAIL){const a=$("fbAlt");a.hidden=false;a.innerHTML=`Prefer email? Write to <a href="mailto:${esc(CONTACT_EMAIL)}?subject=${encodeURIComponent("Road to 100 feedback")}" style="color:var(--primary)">${esc(CONTACT_EMAIL)}</a>.`;}
if(!BE){$("fbGo").disabled=true;$("fbNote").textContent=CONTACT_EMAIL?"The feedback form isn't connected here, so please use the email address below.":"The feedback form isn't connected in this copy of the app.";}
$("fbForm").addEventListener("submit",async e=>{
  e.preventDefault();if(!BE)return;
  const note=$("fbNote"),go=$("fbGo"),msg=$("fbMsg").value.trim(),reply=$("fbReply").value.trim();
  note.className="hint";
  if(msg.length<3){note.className="hint err";note.textContent="Write a few words first.";return;}
  if(reply&&!EMAIL_RE.test(reply)){note.className="hint err";note.textContent="Check the email address, or leave it empty.";return;}
  go.disabled=true;note.textContent="Sending…";
  try{
    await BE.sendFeedback({kind:$("fbKind").value,message:msg,replyTo:reply,page:"v1 · "+(Acc.uid?"signed in":"signed out")});
    $("fbMsg").value="";note.textContent=reply?"Thanks! Your feedback was sent, and we'll reply to "+reply+" if needed.":"Thanks! Your feedback was sent.";
  }catch(err){note.className="hint err";note.textContent=err.message;}
  go.disabled=false;
});
const fbPrefill=()=>{if(Acc.email&&!$("fbReply").value)$("fbReply").value=Acc.email;};

renderVault();

$("paySpouse").checked=state.paySpouse;$("payKids").value=String(state.payKids);
$("paySpouse").addEventListener("change",e=>{state.paySpouse=e.target.checked;save();renderPay(calc(state.conds));});
$("payKids").addEventListener("change",e=>{state.payKids=+e.target.value;save();renderPay(calc(state.conds));});
$("payTDIU").checked=state.payTDIU;
$("payTDIU").addEventListener("change",e=>{state.payTDIU=e.target.checked;save();renderPay(calc(state.conds));renderAcctTab();});
$("payAA").checked=state.payAA;
$("payAA").addEventListener("change",e=>{state.payAA=e.target.checked;save();renderPay(calc(state.conds));});
$("smcK").value=String(state.smcK);
$("smcK").addEventListener("change",e=>{state.smcK=+e.target.value;save();renderPay(calc(state.conds));});
$("smcLevel").value=state.smcLevel;
$("smcLevel").addEventListener("change",e=>{state.smcLevel=e.target.value;save();renderPay(calc(state.conds));});
$("paySchool").value=String(state.paySchool);
$("paySchool").addEventListener("change",e=>{state.paySchool=+e.target.value;save();renderPay(calc(state.conds));});
$("payParents").value=String(state.payParents);
$("payParents").addEventListener("change",e=>{state.payParents=+e.target.value;save();renderPay(calc(state.conds));});
function renderRules(){
  $("routesList").innerHTML=RULES.routes.map(t=>`<li>${esc(t)}</li>`).join("");
  $("rulesAsOf").innerHTML=`<b>Rules current as of ${esc(RULES.asOf)}:</b> ${esc(RULES.summary)}`;
}
// Fetch the published rules file so rate updates reach every copy of the app (web, iPhone, Android) without an app store release.
async function refreshRules(){
  if(!RULES_URL)return;
  try{
    const ctl=new AbortController(),t=setTimeout(()=>ctl.abort(),8000);
    const res=await fetch(RULES_URL,{cache:"no-store",signal:ctl.signal});clearTimeout(t);
    if(!res.ok)return;
    const r=await res.json();
    if(!validRules(r)||r.updated<=RULES.updated)return;
    try{localStorage.setItem("road100rules",JSON.stringify(r))}catch(e){}
    applyRulesData(r);renderRules();update(false);
    const s=$("smcLevel");if(state.smcLevel&&PAY.smc.alone[state.smcLevel]==null){state.smcLevel="";s.value="";save();renderPay(calc(state.conds));}
    renderClaims();renderAcctTab();
  }catch(e){}
}

renderRules();
update(true);
let startTab="tracker";
try{startTab=localStorage.getItem("road100tab")||"tracker"}catch(e){}
const HASHTAB={"#games":"games","#tracker":"tracker","#appointments":"appts","#claims":"claims","#account":"account","#feedback":"account"};
if(HASHTAB[location.hash])startTab=HASHTAB[location.hash];
if(startTab!=="tracker")showTab(startTab);
initAccounts();
refreshRules();
})();
