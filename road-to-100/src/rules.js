// Shape check for va-rules.json, used by the app before it trusts a downloaded rules file, and by scripts/check-rules.mjs.
export function validRules(r){
  try{
    if(!r||r.schema!==1||!/^\d{4}-\d{2}-\d{2}$/.test(String(r.updated))||typeof r.asOf!=="string"||typeof r.summary!=="string")return false;
    if(!Array.isArray(r.milestones)||!r.milestones.length||!r.milestones.every(x=>Number.isFinite(x.at)&&typeof x.text==="string"))return false;
    if(!Array.isArray(r.routes)||!r.routes.every(x=>typeof x==="string"))return false;
    if(!Array.isArray(r.compSteps)||r.compSteps.length<2||!r.compSteps.every(x=>typeof x==="string"&&x))return false;
    const p=r.pay,num=v=>typeof v==="number"&&Number.isFinite(v)&&v>=0;
    if(!p||typeof p.effective!=="string"||!num(p.low[10])||!num(p.low[20]))return false;
    if(![30,40,50,60,70,80,90,100].every(k=>Array.isArray(p.table[k])&&p.table[k].length===8&&p.table[k].every(num)))return false;
    const s=p.smc,LV=["L","L½","M","M½","N","N½","O/P","R.1","R.2/T","S"];
    if(!s||!num(s.k)||!LV.every(k=>num(s.alone[k]))||!Array.isArray(s.withK)||!s.withK.every(k=>LV.includes(k)))return false;
    return true;
  }catch(e){return false;}
}
