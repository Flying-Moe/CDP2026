import { seasonYear, activeYear, draftYear, publishing, publicationLockId, isDraft, prepareNextSeason, previewActivation, finalizeAndActivate, cancelPublication } from "./season-store.js";
import { canActivate } from "./season-domain.js";

export function setupSeasonAdmin() {
 const $=id=>document.getElementById(id);
 if(!$("season-admin"))throw Error("Season controls missing");
 $("season-status").textContent="Editing "+seasonYear+(isDraft()?" (private draft)":" (active)")+" · Public season "+activeYear+(publishing?" · Locked for publication":"");
 const select=$("season-selector");
 select.replaceChildren();
 for(const year of [activeYear,draftYear].filter(Boolean)){
  const option=document.createElement("option");option.value=year;option.textContent=year+(year===activeYear?" – Active":" – Draft");select.append(option);
 }
 select.value=seasonYear;
 select.onchange=()=>{
  if(!confirm("Change editing season? Close all open lists before switching.")){select.value=seasonYear;return;}
  if(select.value==="2027"&&draftYear==="2027"){location.assign("next-season/draft-intake.html");return;}
  const url=new URL(location.href);url.searchParams.set("season",select.value);location.assign(url);
 };
 if(isDraft()){
  document.querySelector('#admin-tabs button[data-tab="people"]').hidden=true;
  localStorage.setItem("cdp_admin_active_tab","players");
 }
 const prep=$("season-prepare"),preview=$("season-preview"),activate=$("season-activate"),cancel=$("season-cancel"),status=$("season-result");
 const backup=$("season-backup-confirm"),results=$("season-results-confirm");
 const reviewPanel=$("season-release-review");
 reviewPanel.hidden=!draftYear;
 $("season-intake-link").hidden=draftYear!=="2027";
 prep.hidden=!!draftYear||isDraft();
 cancel.hidden=!publishing||isDraft();
 activate.hidden=isDraft();
 let reviewed=null,working=false;
 const clearReview=()=>{reviewed=null;backup.checked=false;results.checked=false;};
 const refresh=()=>{
  const ready=!!reviewed&&!reviewed.problems.length&&reviewed.count>0&&!publishing;
  backup.disabled=results.disabled=working||!ready;
  activate.disabled=working||!ready||!backup.checked||!results.checked||!canActivate({activeYear,draftYear});
  select.disabled=prep.disabled=preview.disabled=cancel.disabled=working;
  preview.disabled=working||publishing;
 };
 backup.onchange=results.onchange=refresh;
 const busy=fn=>async()=>{
  if(working)return;
  working=true;refresh();
  try{await fn();}catch(e){clearReview();status.textContent=e.message;reviewPanel.hidden=false;}
  finally{working=false;refresh();}
 };
 prep.onclick=busy(async()=>{
  if(!confirm("Prepare private lists for the next season? Nothing is published or changed in the active season."))return;
  const year=await prepareNextSeason();
  const url=new URL(location.href);url.searchParams.set("season",year);location.assign(url);
 });
 preview.onclick=busy(async()=>{
  clearReview();status.textContent="Checking readiness and closing results…";
  const result=await previewActivation();
  const ranking=result.closingPreview.ranking.map(r=>r.rank+". "+r.name+" — "+r.totalScore+" pts, "+r.hits+" hits").join("\n");
  const first=result.closingPreview.firstBlood.map(p=>p.playerName+" — "+p.name+" ("+p.date+")").join("; ")||"None";
  const awards=(result.closingAwards.badges||[]).flatMap(b=>{
   const winners=[...(b.players||[]).map(p=>p.name),...Object.entries(b.tiers||{}).flatMap(([tier,data])=>(data.players||[]).map(p=>p.name+" ("+tier+")"))];
   return winners.length?[b.name+": "+winners.join(", ")]:[];
  }).join("\n")||"None";
  reviewed=result;
  status.textContent=result.readyCount+"/"+result.count+" participating lists ready in "+result.state.draftYear+" · "+result.inactiveCount+" inactive\nEstimated atomic writes: "+result.estimatedWrites+
   "\n"+(result.problems.length?result.problems.join("\n"):"All active lists ready.")+
   "\n\nProposed final "+activeYear+" standings:\n"+ranking+"\nFirst Blood: "+first+
   "\n\nProposed final displayed badge awards:\n"+awards+"\n\nReview ID: "+result.reviewId.slice(0,12)+
   "\n"+(canActivate({activeYear,draftYear})?"Review results and confirm final backup before activation.":"Activation available on/after January 1, 00:00 Copenhagen.");
 });
 activate.onclick=busy(async()=>{
  if(!reviewed||reviewed.problems.length||!reviewed.count||!backup.checked||!results.checked||!canActivate({activeYear,draftYear}))throw Error("Complete the release checklist first.");
  const approvedReviewId=reviewed.reviewId;
  if(!confirm("Seal "+activeYear+" forever and publish "+draftYear+" now? This is irreversible. No historical lists will be deleted."))return;
  status.textContent="Verifying the reviewed snapshot and publishing atomically…";
  const year=await finalizeAndActivate(approvedReviewId);
  const url=new URL(location.href);url.searchParams.set("season",year);location.assign(url);
 });
 cancel.onclick=busy(async()=>{
  if(!confirm("Cancel this release lock without publishing?"))return;
  await cancelPublication(publicationLockId);location.reload();
 });
 if(publishing)status.textContent="Publication lock exists. Verify current state, then cancel this lock if no release is running.";
 refresh();
}
