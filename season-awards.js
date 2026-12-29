// Historic award inputs match the 2026 Statistics page: keep the original engine
// and its output quirks; corrections are never retroactive without an audit.
import {evaluateBadges as evaluateLegacyBadges} from "./legacy-2026-badges.js";
import {evaluateBadges} from "./badges.engine.js";
import {legacy2026Totals} from "./legacy-score.js";
import {LEGACY_YEAR,isParticipant,projectForStats,totalsFor} from "./season-domain.js";
const TIERS=["bronze","silver","gold","prestige"];
export function legacyStatsPlayers(players){
 return players.filter(p=>p.active!==false&&p.entries?.[LEGACY_YEAR]?.active!==false)
  .map(p=>({id:p.id,name:p.name,hits:p.hits||0,entries:p.entries||{},scoreHistory:p.scoreHistory||[]}));
}
export function legacyBadgeContext(players){
 const rows=legacyStatsPlayers(players);
 const deaths=Object.fromEntries(rows.map(p=>[p.id,(p.entries?.[LEGACY_YEAR]?.picks||[]).filter(x=>x.deathDate).map(x=>x.deathDate)]).filter(([,dates])=>dates.length));
 return {year:LEGACY_YEAR,deaths,players:rows.map(p=>{
  const entry=p.entries[LEGACY_YEAR],score=entry?legacy2026Totals(p):{};
  return {...p,hits:score.hits||0,totalScore:score.totalScore||0,penalty:score.penalty||0,
   approvedPicks:entry?.picks?.filter(x=>x.status==="approved").length||0,avgPickAge:null};
 })};
}
export function evaluateSeasonBadges(context){
 return context.year===LEGACY_YEAR?evaluateLegacyBadges(context):evaluateBadges(context);
}
// Keep only tiers/awards actually displayed by the old UI. Archive highest tier per
// participant, plus complete serialized engine result separately for audit.
export function visibleAwardRows(results){
 return results.filter(b=>b.type==="single"||b.type==="tiered").map(b=>{
  if(b.type==="single")return {...b,players:Array.isArray(b.players)?b.players:[]};
  const highest=new Map();
  for(const tier of TIERS)for(const p of b.tiers?.[tier]?.players||[])highest.set(p.id,tier);
  const tiers=Object.fromEntries(TIERS.map(tier=>{
   const players=(b.tiers?.[tier]?.players||[]).filter(p=>highest.get(p.id)===tier);
   return [tier,{players,unlocked:players.length>0}];
  }));
  return {...b,tiers};
 });
}
export function closingAwards(players,year){
 let context;
 if(year===LEGACY_YEAR) context=legacyBadgeContext(players);
 else{
  const rows=players.filter(p=>isParticipant(p,year)).map(p=>({...projectForStats(p,year),...totalsFor(p,year),approvedPicks:totalsFor(p,year).approvedCount,avgPickAge:null}));
  context={year,players:rows,deaths:Object.fromEntries(rows.map(p=>[p.id,(p.entries[year].picks||[]).filter(x=>x.deathDate).map(x=>x.deathDate)]))};
 }
 const raw=evaluateSeasonBadges(context);
 return {badges:visibleAwardRows(raw),badgeEngineResults:raw,badgeEngineVersion:year===LEGACY_YEAR?"legacy-2026-frozen":"season-v1"};
}
export function closingCanonicalFor(player,year,publicPeople){
 const catalog=new Map(publicPeople.map(p=>[p.id,p]));
 return [...new Set((player.entries?.[year]?.picks||[]).map(p=>p.personId).filter(Boolean))].sort().map(id=>{
  const p=catalog.get(id);return p?{id,name:p.name??null,nameNormalized:p.nameNormalized??null,birthDate:p.birthDate??null,deathDate:p.deathDate??null}:{id,missing:true};
 });
}
