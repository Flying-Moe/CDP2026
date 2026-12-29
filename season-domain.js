import { legacy2026Totals } from "./legacy-score.js";
// Pure, Firebase-free season rules. 2026 is the one legacy season.
export const LEGACY_YEAR = "2026";
export const PICK_LIMIT = 20;
export function validYear(value) {
  return typeof value === "string" && /^20\d{2}$/.test(value);
}
export function nextYear(year) {
  if (!validYear(year) || year === "2099") throw new Error("Invalid season year");
  return String(Number(year) + 1);
}
export function normalizeControl(data) {
  if (data == null) return { activeYear: LEGACY_YEAR, draftYear: null, publishing: false };
  if (!validYear(data.activeYear) ||
      (data.draftYear != null && data.draftYear !== nextYear(data.activeYear)) ||
      (data.publishing != null && typeof data.publishing !== "boolean") ||
      (data.publishing === true && (!data.draftYear || typeof data.lockId !== "string" || !/^[a-zA-Z0-9-]{16,80}$/.test(data.lockId))) ||
      (data.publishing !== true && data.lockId != null)) {
    throw new Error("Invalid season control document");
  }
  return { activeYear: data.activeYear, draftYear: data.draftYear ?? null, publishing: data.publishing === true, ...(data.publishing===true?{lockId:data.lockId}:{}) };
}
export function seasonEntry(player, year) {
  return player.entries?.[year] || null;
}
export function isParticipant(player, year) {
  const entry = seasonEntry(player, year);
  return !!entry && entry.active !== false &&
    (year !== LEGACY_YEAR || player.active !== false);
}
export function hasEntry(player, year) {
  return !!seasonEntry(player, year);
}
export function scoreHistoryFor(player, year) {
  return (year === LEGACY_YEAR ? player.scoreHistory : seasonEntry(player, year)?.scoreHistory) ?? [];
}
export function emptyEntry(active = true) {
  return { active, picks: [], scoreHistory: [], firstBlood: false };
}
export function validISO(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value + "T00:00:00Z");
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}
export function ageAt(birth, end) {
  if (!validISO(birth) || !validISO(end) || end < birth) return null;
  let age = Number(end.slice(0,4)) - Number(birth.slice(0,4));
  if (end.slice(5) < birth.slice(5)) age--;
  return age;
}
export function isSeasonDeath(pick, year) {
  return pick.status === "approved" && validISO(pick.deathDate) &&
    pick.deathDate.slice(0,4) === year;
}
export function totalsFor(player, year) {
  const picks = seasonEntry(player,year)?.picks || [];
  let hitPoints = 0, hits = 0;
  const seen = new Set();
  for (const pick of picks) {
    if (!isSeasonDeath(pick,year)) continue;
    const age = ageAt(pick.birthDate,pick.deathDate);
    if (age === null) continue;
    const key = pick.personId || pick.normalizedName?.trim().toLowerCase() || pick.id;
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    hitPoints += Math.max(1,100-age);
    hits++;
  }
  let penalty = 0;
  for (const h of scoreHistoryFor(player,year)) {
    if (Number.isFinite(h.delta)) penalty += h.delta;
  }
  return { hitPoints, hits, penalty, totalScore:hitPoints+penalty,
    approvedCount:picks.filter(p=>p.status==="approved").length };
}
export function projectForStats(player, year) {
  const entry = seasonEntry(player,year);
  if (!entry) return player;
  return { ...player, scoreHistory:scoreHistoryFor(player,year),
    entries:{ [year]:{ ...entry, picks:(entry.picks||[]).map(p=>({
      ...p, deathDate:isSeasonDeath(p,year)?p.deathDate:""
    })) } } };
}
export function readiness(player, year) {
  if (!isParticipant(player,year)) return [];
  const picks=seasonEntry(player,year).picks || [];
  const problems=[];
  if (picks.length!==PICK_LIMIT) problems.push("Expected exactly 20 picks");
  if (picks.some(p=>p.status!=="approved")) problems.push("Unapproved picks");
  if (picks.some(p=>!p.personId || !validISO(p.birthDate))) problems.push("Missing identity or valid birth date");
  if (picks.some(p=>p.deathDate && (!validISO(p.deathDate)||p.deathDate < year+"-01-01"))) problems.push("Pick died before the season or has an invalid death date");
  const ids=picks.map(p=>p.personId).filter(Boolean);
  if (new Set(ids).size!==ids.length) problems.push("Duplicate person");
  return problems;
}
export function dateInCopenhagen(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Copenhagen",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(now);
  return ["year","month","day"].map(type=>parts.find(p=>p.type===type)?.value).join("-");
}
export function canActivate(control, now=new Date()) {
  return control.draftYear===nextYear(control.activeYear) &&
    dateInCopenhagen(now)>=control.draftYear+"-01-01";
}
export function archiveSummary(players, year) {
  const ranking=players.filter(p=>isParticipant(p,year)).map(p=>({
    id:p.id,name:p.name,...totalsFor(p,year)
  })).sort((a,b)=>b.totalScore-a.totalScore||b.hits-a.hits||a.name.localeCompare(b.name));
  const firstDates=[];
  for(const p of players.filter(p=>isParticipant(p,year))) {
    for(const pick of seasonEntry(p,year).picks||[]) if(isSeasonDeath(pick,year))
      firstDates.push({playerId:p.id,playerName:p.name,personId:pick.personId||"",name:pick.normalizedName||pick.raw||"",date:pick.deathDate});
  }
  firstDates.sort((a,b)=>a.date.localeCompare(b.date));
  return {ranking:ranking.map((p,i)=>({...p,rank:i+1})),firstBlood:firstDates.filter(p=>p.date===firstDates[0]?.date)};
}

// Canonical dates are checked immediately before activation: a player imported
// in December must not unknowingly retain a person confirmed dead in December.
export function canonicalProblems(player, year, people) {
  if (!isParticipant(player,year)) return [];
  return (seasonEntry(player,year).picks||[]).flatMap(pick=>{
    const person=people[pick.personId];
    const label=pick.normalizedName||pick.raw||pick.personId||"Unknown";
    if(!person) return [label+": missing canonical identity"];
    if(!validISO(person.birthDate)||person.birthDate!==pick.birthDate)
      return [label+": verify canonical birth date"];
    if(person.deathDate && (!validISO(person.deathDate)||person.deathDate<year+"-01-01"))
      return [label+": died before season or invalid canonical death date"];
    if((person.deathDate||"")!==(pick.deathDate||""))
      return [label+": canonical death date changed; refresh pick before activation"];
    return [];
  });
}

export function escapeHTML(value) {
  return String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}

// The existing 2026 scoreboard must not change unnoticed during cutover.
export function legacyScoreDifferences(players) {
  return players.flatMap(p=>{
    const oldMember=p.active===true && p.entries?.[LEGACY_YEAR]?.active!==false;
    const newMember=isParticipant(p,LEGACY_YEAR);
    if(oldMember!==newMember)return [{id:p.id,name:p.name,fields:["membership"],legacy:oldMember,candidate:newMember}];
    if(!oldMember)return [];
    const legacy=legacy2026Totals(p), candidate=totalsFor(p,LEGACY_YEAR);
    const fields=["hitPoints","hits","penalty","totalScore","approvedCount"].filter(k=>legacy[k]!==candidate[k]);
    return fields.length?[{id:p.id,name:p.name,fields,legacy,candidate}]:[];
  });
}

// A participant added during December must be explicitly synced or deactivated in the private draft.
export function draftCoverageProblems(live, drafts, oldYear, year) {
  const draftById=new Map(drafts.map(p=>[p.id,p]));
  const problems=[];
  for(const p of live.filter(p=>isParticipant(p,oldYear))) {
    if(!draftById.get(p.id)?.entries?.[year])problems.push(p.name+": no next-season draft; sync players and explicitly include or deactivate");
  }
  const normalized=new Map();
  for(const p of drafts.filter(p=>isParticipant(p,year))){
    const name=String(p.name||"").normalize("NFKC").trim().toLowerCase();
    if(!name)problems.push("Unnamed participant in draft");
    else if(normalized.has(name))problems.push(p.name+": duplicate participating player name; verify identity");
    else normalized.set(name,p.id);
  }
  return problems;
}
