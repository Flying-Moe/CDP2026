// Initial/private lists are capped at 20. Once a season is live, an approved
// in-season death frees a slot, but the original scored pick remains in history.
import {LEGACY_YEAR,PICK_LIMIT,isSeasonDeath,ageAt} from "./season-domain.js";
export function remainingSlots(picks,year,{draft=false}={}){
 if(!draft&&year===LEGACY_YEAR)return Infinity; // preserve the existing 2026 admin workflow
 const live=picks.filter(p=>draft||!isSeasonDeath(p,year)||ageAt(p.birthDate,p.deathDate)===null).length;
 return Math.max(0,PICK_LIMIT-live);
}
export function requiresReplacementReview(picks,newCount,year,{draft=false}={}){
 return !draft&&year!==LEGACY_YEAR&&picks.length+newCount>PICK_LIMIT;
}
export function mayRemovePick(pick,year,{draft=false}={}){
 return draft||year===LEGACY_YEAR||!isSeasonDeath(pick,year);
}
