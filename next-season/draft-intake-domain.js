export const YEAR="2027";
export const LIMIT=20;
export const CONTROL={activeYear:"2026",draftYear:"2027",publishing:false};
export function normalizeName(value){return String(value??"").toLowerCase().replace(/\./g,"").replace(/\s+/g," ").trim()}
export function validISO(value){
 if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
 const n=Date.parse(value+"T00:00:00Z");
 return Number.isFinite(n)&&new Date(n).toISOString().slice(0,10)===value;
}
export function emptyEntry(active=true){return {active,picks:[],scoreHistory:[],firstBlood:false}}
export function parseList(text,makeId=()=>crypto.randomUUID()){
 const lines=String(text).split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
 if(lines.length>LIMIT)throw Error("A list may contain no more than 20 picks.");
 return lines.map(line=>{
  const clean=line.replace(/^\s*(?:\d{1,2}[.)]\s*|[-•*]\s+)/,"");
  const iso=clean.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  const dmy=clean.match(/\b(\d{1,2})[./-](\d{1,2})[./-](\d{4})\b/);
  let name=clean,birthDate="";
  if(iso){birthDate=iso[1];name=clean.replace(iso[0],"").trim()}
  else if(dmy){birthDate=dmy[3]+"-"+dmy[2].padStart(2,"0")+"-"+dmy[1].padStart(2,"0");name=clean.replace(dmy[0],"").trim()}
  name=name.replace(/[\s,;|()\[\]–—-]+$/,"").trim();
  if(!name||name.length>200)throw Error("A pick has an empty or excessively long name.");
  return {id:makeId(),raw:line,normalizedName:name,birthDate:validISO(birthDate)?birthDate:"",status:"pending",personId:null,deathDate:""}
 });
}
export function validateInput(name,birth){
 if(!name.trim()||name.trim().length>200)throw Error("Enter a valid name.");
 if(birth&&(!validISO(birth)||birth<"1800-01-01"||birth>=YEAR+"-01-01"))throw Error("Enter a valid date of birth.");
}
export function resolvePick(name,birth,publicPeople,privatePeople){
 validateInput(name,birth);
 const key=normalizeName(name);
 const records=[...publicPeople,...privatePeople].filter(x=>normalizeName(x.nameNormalized||x.name)===key);
 const exact=birth?records.filter(x=>x.birthDate===birth):records;
 let found;
 if(exact.length===1)found=exact[0];
 else if(exact.length>1)throw Error("Multiple matching identities; resolve before approving.");
 else if(records.length)throw Error("A matching name has a conflicting or missing birth date. Review the existing identity.");
 if(!found){
   if(!birth)throw Error("New celebrity: enter and verify a birth date.");
   return {kind:"new",person:{name:name.trim(),nameNormalized:key,birthDate:birth,deathDate:""}}
 }
 if(!validISO(found.birthDate)||found.birthDate>=YEAR+"-01-01")throw Error("Existing identity has no valid birth date.");
 if(found.deathDate&&(!validISO(found.deathDate)||found.deathDate<YEAR+"-01-01"))throw Error("This person was deceased before the season or has an invalid death date.");
 return {kind:"existing",person:found};
}
export function duplicatePick(picks,id,name,personId){
 const wanted=normalizeName(name);
 return picks.some(p=>p.id!==id&&(normalizeName(p.normalizedName||p.raw)===wanted||(personId&&p.personId===personId)));
}
export function validControl(value){
 return !!value&&Object.keys(CONTROL).every(k=>value[k]===CONTROL[k]);
}
export function listStatus(entry){
 const picks=entry?.picks||[];
 const approved=picks.filter(p=>p.status==="approved"&&p.personId&&validISO(p.birthDate)).length;
 const unique=new Set(picks.map(p=>p.personId||normalizeName(p.normalizedName||p.raw))).size;
 return {total:picks.length,approved,ready:picks.length===LIMIT&&approved===LIMIT&&unique===LIMIT};
}
