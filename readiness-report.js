// Pure shared preflight for Stage1 read-only readiness and the Stage2 release.
// Arrays are Firestore data projected with their document ID. No writes or external calls.
import { LEGACY_YEAR, isParticipant, readiness, canonicalProblems, draftCoverageProblems, legacyScoreDifferences, archiveSummary } from "./season-domain.js";
function personMap(publicPeople, draftPeople){
 const people=Object.fromEntries(publicPeople.map(p=>[p.id,p]));
 const normalized=p=>String(p.nameNormalized||p.name||"").normalize("NFKC").trim().toLowerCase();
 const names=new Map(publicPeople.map(p=>[normalized(p),p.id])),conflicts=new Set();
 for(const p of draftPeople){
  const key=normalized(p);
  if(people[p.id]||names.has(key)&&names.get(key)!==p.id)conflicts.add(p.id);
  else{people[p.id]=p;names.set(key,p.id)}
 }
 return {people,conflicts};
}
function issuesFor(p,year,canonical){
 const conflict=(p.entries[year].picks||[]).filter(x=>canonical.conflicts.has(x.personId)).map(x=>(x.normalizedName||x.raw)+": private identity conflicts with the public catalog; revalidate");
 return [...readiness(p,year),...canonicalProblems(p,year,canonical.people),...conflict];
}
export function buildReadinessReport({state,livePlayers,draftPlayers,publicPeople,privatePeople}){
 const year=state.draftYear;
 if(!year)throw new Error("No prepared season");
 const canonical=personMap(publicPeople,privatePeople);
 const participantRows=draftPlayers.filter(p=>isParticipant(p,year)).map(p=>({id:p.id,name:p.name,issues:issuesFor(p,year,canonical),approved:(p.entries[year].picks||[]).filter(x=>x.status==="approved").length,count:(p.entries[year].picks||[]).length}));
 const problems=[...participantRows.flatMap(p=>p.issues.map(reason=>p.name+": "+reason)),...draftCoverageProblems(livePlayers,draftPlayers,state.activeYear,year)];
 const parity=state.activeYear===LEGACY_YEAR?legacyScoreDifferences(livePlayers):[];
 for(const diff of parity)problems.push(diff.name+": historical score mismatch; review before sealing ("+diff.fields.join(", ")+")");
 if(!participantRows.length)problems.push("No active participants prepared");
 if(livePlayers.some(p=>p.entries?.[year]))problems.push("Unexpected future entry already public. Stop and audit.");
 const used=new Set(draftPlayers.filter(p=>isParticipant(p,year)).flatMap(p=>(p.entries[year].picks||[]).map(x=>x.personId).filter(Boolean)));
 const privateIds=new Set(privatePeople.map(p=>p.id));
 const writes=livePlayers.filter(p=>p.entries?.[state.activeYear]).length+participantRows.length+[...used].filter(id=>privateIds.has(id)).length+2;
 if(writes>450)problems.push("Publication exceeds safe atomic write budget. Stop and review.");
 return {state,problems,count:participantRows.length,readyCount:participantRows.filter(p=>!p.issues.length).length,inactiveCount:draftPlayers.filter(p=>p.entries?.[year]?.active===false).length,participantRows,parity,estimatedWrites:writes,closingPreview:archiveSummary(livePlayers,state.activeYear),canonical};
}
// Digest of all game fields relevant to closing and draft approval. Lock fields are excluded.
// Stable recursive ordering prevents Firestore property order or unordered query rows changing the digest.
// Unknown non-plain typed values must supply a JSON representation (e.g. Firestore Timestamp).
function stable(value){
 if(value===undefined)return null;
 if(value===null||typeof value==="string"||typeof value==="boolean"||typeof value==="number")return value;
 if(Array.isArray(value))return value.map(stable);
 if(value instanceof Date)return value.toISOString();
 if(typeof value.toJSON==="function")return stable(value.toJSON());
 if(Object.getPrototypeOf(value)!==Object.prototype)throw Error("Unsupported review value; do not seal");
 return Object.fromEntries(Object.keys(value).sort().map(k=>[k,stable(value[k])]));
}
function ordered(rows){return [...rows].sort((a,b)=>a.id.localeCompare(b.id))}
export async function reviewFingerprint(input){
 const {state,livePlayers,draftPlayers,publicPeople,privatePeople}=input;
 const value=stable({
  activeYear:state.activeYear,draftYear:state.draftYear,
  livePlayers:ordered(livePlayers).map(p=>({id:p.id,name:p.name,active:p.active,score:p.score,firstBlood:p.firstBlood,locked:p.locked,scoreHistory:p.scoreHistory,entry:p.entries?.[state.activeYear]})),
  draftPlayers:ordered(draftPlayers).map(p=>({id:p.id,name:p.name,revision:p.revision,entry:p.entries?.[state.draftYear]})),
  publicPeople:ordered(publicPeople).map(p=>({id:p.id,name:p.name,nameNormalized:p.nameNormalized,birthDate:p.birthDate,deathDate:p.deathDate})),
  privatePeople:ordered(privatePeople).map(p=>({id:p.id,name:p.name,nameNormalized:p.nameNormalized,birthDate:p.birthDate,deathDate:p.deathDate}))
 });
 const hash=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(value)));
 return [...new Uint8Array(hash)].map(b=>b.toString(16).padStart(2,"0")).join("");
}
