// Browser adapter. Draft data NEVER belongs under public players/people.
import { db } from "./firebase.js";
import { collection, doc, getDocFromServer, getDocsFromServer, runTransaction, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";
import { LEGACY_YEAR, normalizeControl, nextYear, emptyEntry, canActivate, readiness, archiveSummary, scoreHistoryFor, projectForStats, totalsFor, isParticipant, canonicalProblems, legacyScoreDifferences, draftCoverageProblems } from "./season-domain.js";
import { closingAwards, closingCanonicalFor } from "./season-awards.js";
import { buildReadinessReport, reviewFingerprint } from "./readiness-report.js";

export let seasonYear = LEGACY_YEAR;
export let activeYear = LEGACY_YEAR;
export let draftYear = null;
export let publishing = false;
export let publicationLockId = null;
export let seasonReady = false;
const controlRef = () => doc(db,"seasonControl","current");
export const privatePlayers = year => collection(db,"seasonDrafts",year,"players");
export const privatePeople = year => collection(db,"seasonDrafts",year,"people");
export const privatePlayerRef = (year,id) => doc(db,"seasonDrafts",year,"players",id);
export const privatePersonRef = (year,id) => doc(db,"seasonDrafts",year,"people",id);
const publicPlayerRef = id => doc(db,"players",id);
const publicPersonRef = id => doc(db,"people",id);
async function readControl() {
  const snap=await getDocFromServer(controlRef());
  return normalizeControl(snap.exists()?snap.data():null);
}
export async function initializeSeason({admin=false}={}) {
  const state=await readControl();
  activeYear=state.activeYear; draftYear=state.draftYear; publishing=state.publishing; publicationLockId=state.lockId||null;
  const wanted=admin?new URLSearchParams(location.search).get("season"):null;
  if (wanted && wanted!==activeYear && wanted!==draftYear) throw new Error("Season is neither active nor prepared");
  seasonYear=wanted||activeYear;
  seasonReady=true;
  return state;
}
export function entryPath(field) { return "entries."+seasonYear+"."+field; }
export function isDraft() { return seasonYear===draftYear; }
export function editingPlayers() { return isDraft()?privatePlayers(seasonYear):collection(db,"players"); }
export function editingPlayerRef(id) { return isDraft()?privatePlayerRef(seasonYear,id):publicPlayerRef(id); }
export function newPersonCollection() { return isDraft()?privatePeople(seasonYear):collection(db,"people"); }
export async function editingPersonSnapshot(id) {
  if(isDraft()){
    const privateSnap=await getDocFromServer(privatePersonRef(seasonYear,id));
    if(privateSnap.exists())return privateSnap;
  }
  return getDocFromServer(publicPersonRef(id));
}
export async function assertEditableSeason() {
  if (!seasonReady) throw new Error("Season not loaded");
  const state=await readControl();
  if (seasonYear!==state.activeYear && seasonYear!==state.draftYear) throw new Error("Season changed; reload Admin before editing.");
  if(state.publishing) throw new Error("Season is locked for publication. Finish or cancel the release first.");
  return state;
}
export async function assertActiveSeason() {
  const state=await assertEditableSeason();
  if(seasonYear!==state.activeYear) throw new Error("Public celebrity edits are disabled in draft");
  return state;
}
export async function prepareNextSeason() {
  if (!seasonReady || isDraft()) throw new Error("Open the active season first");
  const refs=(await getDocsFromServer(collection(db,"players"))).docs.map(p=>p.ref);
  if (refs.length>450) throw new Error("Too many players for atomic preparation");
  return runTransaction(db,async tx=>{
    const ctrl=await tx.get(controlRef());
    const state=normalizeControl(ctrl.exists()?ctrl.data():null);
    if(state.activeYear!==seasonYear || state.publishing) throw new Error("Season changed or locked; reload");
    if(state.draftYear) return state.draftYear;
    const year=nextYear(state.activeYear);
    const docs=await Promise.all(refs.map(ref=>tx.get(ref)));
    const existing=await Promise.all(docs.filter(p=>p.exists()).map(p=>tx.get(privatePlayerRef(year,p.id))));
    if(existing.some(p=>p.exists())) throw new Error("Private draft already exists without control. Review it before preparing.");
    for(const p of docs.filter(p=>p.exists())) {
      const data=p.data();
      if(data.entries?.[year]) throw new Error("Unexpected future entry in public data. Stop and audit before continuing.");
      const previous=data.entries?.[state.activeYear];
      tx.set(privatePlayerRef(year,p.id),{name:data.name,
        entries:{[year]:emptyEntry(!!previous && previous.active!==false && (state.activeYear!==LEGACY_YEAR || data.active!==false))},revision:0});
    }
    tx.set(controlRef(),{activeYear:state.activeYear,draftYear:year,publishing:false});
    return year;
  });
}
function serializable(value) { return JSON.parse(JSON.stringify(value)); }
function asPlayers(snap) { return snap.docs.filter(p=>p.exists()).map(p=>({...p.data(),id:p.id})); }
export async function previewActivation() {
  const state=await readControl();
  if(!state.draftYear) throw new Error("No prepared season");
  if(seasonYear!==state.activeYear && seasonYear!==state.draftYear) throw new Error("Season changed; reload");
  const [draft,publicCatalog,privateCatalog,live]=await Promise.all([
    getDocsFromServer(privatePlayers(state.draftYear)),
    getDocsFromServer(collection(db,"people")),
    getDocsFromServer(privatePeople(state.draftYear)),getDocsFromServer(collection(db,"players"))
  ]);
  const input={state,livePlayers:asPlayers(live),draftPlayers:asPlayers(draft),publicPeople:asPlayers(publicCatalog),privatePeople:asPlayers(privateCatalog)};
  const {canonical,...report}=buildReadinessReport(input);
  return {...report,closingAwards:serializable(closingAwards(input.livePlayers,state.activeYear)),reviewId:await reviewFingerprint(input)};
}
// Lock both the live and private seasons before gathering the collections.
// The release rules MUST enforce this lock on every relevant write.
async function lockPublication(){
  const lockId=crypto.randomUUID();
  return runTransaction(db,async tx=>{
    const ctrl=await tx.get(controlRef());
    const state=normalizeControl(ctrl.exists()?ctrl.data():null);
    if(state.activeYear!==seasonYear || !canActivate(state)) throw new Error("Season may only be finalized on/after January 1 (Copenhagen)");
    if(state.publishing)throw new Error("A publication lock already exists. Review or cancel it first.");
    const locked={...state,publishing:true,lockId};
    tx.set(controlRef(),locked);
    return locked;
  });
}
export async function cancelPublication(expectedLockId){
  if(!expectedLockId)throw new Error("Missing publication lock ID; reload Admin.");
  return runTransaction(db,async tx=>{
    const ctrl=await tx.get(controlRef());
    const state=normalizeControl(ctrl.exists()?ctrl.data():null);
    if(state.activeYear!==seasonYear || !state.publishing)return;
    if(state.lockId!==expectedLockId)throw new Error("Publication lock changed; reload Admin.");
    tx.set(controlRef(),{activeYear:state.activeYear,draftYear:state.draftYear,publishing:false});
  });
}
export async function finalizeAndActivate(expectedReviewId) {
  if(seasonYear!==activeYear) throw new Error("Open the active season before finalizing");
  // Require a freshly reviewed preview; old / direct button handlers cannot bypass the check.
  const preview=await previewActivation();
  if(!canActivate(preview.state))throw new Error("Season may only be finalized on/after January 1 (Copenhagen)");
  if(preview.problems.length)throw new Error(preview.problems.join("\n"));
  if(!expectedReviewId || preview.reviewId!==expectedReviewId)throw new Error("Game data changed or was not reviewed. Check readiness again.");
  const locked=await lockPublication();
  try{
    const year=locked.draftYear;
    const [live,draft,publicCatalog,privateCatalog]=await Promise.all([
      getDocsFromServer(collection(db,"players")),getDocsFromServer(privatePlayers(year)),
      getDocsFromServer(collection(db,"people")),getDocsFromServer(privatePeople(year))
    ]);
    const activeDraft=asPlayers(draft).filter(p=>isParticipant(p,year));
    const ids=[...new Set(activeDraft.flatMap(p=>(p.entries[year]?.picks||[]).map(x=>x.personId).filter(Boolean)))];
    const privateIds=new Set(privateCatalog.docs.map(p=>p.id));
    const privateUsed=ids.filter(id=>privateIds.has(id));
    // No chunked publication: if the transaction is too large, STOP without publishing a partial list.
    const writes=live.docs.filter(p=>p.data().entries?.[locked.activeYear]).length+activeDraft.length+privateUsed.length+2;
    if(writes>450)throw new Error("Publication exceeds safe atomic write budget. Use a reviewed server-side release plan.");
    return await runTransaction(db,async tx=>{
      const ctrl=await tx.get(controlRef());
      const state=normalizeControl(ctrl.exists()?ctrl.data():null);
      if(state.activeYear!==locked.activeYear || state.draftYear!==year || !state.publishing || state.lockId!==locked.lockId || !canActivate(state))throw new Error("Publication lock changed; reload");
      const archive=doc(db,"seasonArchives",state.activeYear);
      const sealed=await tx.get(archive);
      if(sealed.exists()) throw new Error("Archive already exists; no overwrite allowed");
      const [oldDocs,draftDocs,publicDocs,privateDocs]=await Promise.all([
        Promise.all(live.docs.map(p=>tx.get(p.ref))),
        Promise.all(draft.docs.map(p=>tx.get(p.ref))),
        Promise.all(publicCatalog.docs.map(p=>tx.get(p.ref))),
        Promise.all(privateCatalog.docs.map(p=>tx.get(p.ref)))
      ]);
      const players=oldDocs.filter(p=>p.exists()).map(p=>({...p.data(),id:p.id}));
      if(players.some(p=>p.entries?.[year])) throw new Error("Unexpected public future entry. Stop and audit.");
      const allDraftPlayers=draftDocs.filter(p=>p.exists()).map(p=>({...p.data(),id:p.id}));
      const nextPlayers=allDraftPlayers.filter(p=>isParticipant(p,year));
      const reviewInput={state,livePlayers:players,draftPlayers:allDraftPlayers,publicPeople:publicDocs.filter(p=>p.exists()).map(p=>({...p.data(),id:p.id})),privatePeople:privateDocs.filter(p=>p.exists()).map(p=>({...p.data(),id:p.id}))};
      const report=buildReadinessReport(reviewInput);
      const canonical=report.canonical;
      if(report.problems.length)throw new Error(report.problems.join("\n"));
      if(await reviewFingerprint(reviewInput)!==expectedReviewId)throw new Error("Game data changed while locking; review again before publication.");
      const prior=new Map(players.map(p=>[p.id,p]));
      if(state.activeYear===LEGACY_YEAR && legacyScoreDifferences(players).length) throw new Error("Historical 2026 scores differ from the live scorer. Review before sealing.");
      const summary=report.closingPreview;
      const awards=serializable(closingAwards(players,state.activeYear));
      const archivePayload={year:state.activeYear,finalizedAt:serverTimestamp(),releaseId:state.lockId,reviewId:expectedReviewId,playerArchiveCount:players.filter(p=>p.entries?.[state.activeYear]).length,publishedPlayerCount:nextPlayers.length,scoringVersion:"season-v1",rulesVersion:state.activeYear==="2026"?"legacy-2026":"no-july-sweep",...summary,...awards};
      // Stay well below Firestore's 1 MiB document limit. Never publish a partial archive.
      if(new TextEncoder().encode(JSON.stringify(archivePayload)).length>700000)throw new Error("Archive summary too large; stop and review.");

      // Explicitly read any public target IDs absent from the queried collections before writes.
      const newPlayerRefs=nextPlayers.filter(p=>!prior.has(p.id)).map(p=>publicPlayerRef(p.id));
      const newPersonRefs=privateUsed.map(id=>publicPersonRef(id));
      const targets=await Promise.all([...newPlayerRefs,...newPersonRefs].map(ref=>tx.get(ref)));
      if(targets.some(p=>p.exists()))throw new Error("Public identity collision during release");
      for(const p of players.filter(p=>p.entries?.[state.activeYear])) {
        tx.set(doc(archive,"players",p.id),{id:p.id,name:p.name,active:isParticipant(p,state.activeYear),entry:p.entries[state.activeYear],scoreHistory:scoreHistoryFor(p,state.activeYear),totals:totalsFor(p,state.activeYear),canonicalAtClose:closingCanonicalFor(p,state.activeYear,reviewInput.publicPeople),...(state.activeYear===LEGACY_YEAR?{legacyRoot:{active:p.active??null,firstBlood:p.firstBlood??null,score:p.score??null,locked:p.locked??null}}:{})});
      }
      for(const id of privateUsed){
        const person=canonical.people[id];
        if(!person)throw new Error("Missing private identity");
        tx.set(publicPersonRef(id),serializable({name:person.name,nameNormalized:person.nameNormalized,birthDate:person.birthDate,deathDate:person.deathDate||"",createdAt:person.createdAt||""}));
      }
      for(const p of nextPlayers){
        const entry={...p.entries[year],scoreHistory:[],firstBlood:false};
        if(prior.has(p.id))tx.update(publicPlayerRef(p.id),{["entries."+year]:entry});
        else tx.set(publicPlayerRef(p.id),{name:p.name,active:true,locked:false,score:0,scoreHistory:[],firstBlood:false,entries:{[year]:entry}});
      }
      tx.set(archive,archivePayload);
      tx.set(controlRef(),{activeYear:year,draftYear:null,publishing:false});
      return year;
    });
  }catch(error){
    try{await cancelPublication(locked.lockId);}catch{} // no data is published by a failed transaction
    throw error;
  }
}
export async function fetchArchive(year) {
  const snap=await getDocFromServer(doc(db,"seasonArchives",year));
  return snap.exists()?snap.data():null;
}
