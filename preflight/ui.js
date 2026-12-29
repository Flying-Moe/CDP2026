import {auth,db} from "../firebase.js";
import {signInWithEmailAndPassword,onAuthStateChanged} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js";
import {doc,collection,getDocFromServer,getDocsFromServer} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";
import {normalizeControl,LEGACY_YEAR} from "../season-domain.js";
import {buildReadinessReport,reviewFingerprint} from "../readiness-report.js";
const $=id=>document.getElementById(id);
let authorized=null,epoch=0;
function clear(){
 $("result").hidden=true;
 for(const id of ["players","issues","scores"])$(id).replaceChildren();
 for(const id of ["overview","coverage","parity","budget","first","flags"])$(id).textContent="";
}
function row(host,values){
 const el=document.createElement("tr");for(const value of values){const td=document.createElement("td");td.textContent=String(value);el.append(td)}host.append(el);
}
async function control(){
 const s=await getDocFromServer(doc(db,"seasonControl","current"));return normalizeControl(s.exists()?s.data():null);
}
async function all(...path){return (await getDocsFromServer(collection(db,...path))).docs.map(d=>({...d.data(),id:d.id}))}
onAuthStateChanged(auth,async user=>{
 const mine=++epoch;authorized=null;clear();$("check").disabled=false;$("authorized").hidden=true;$("login").hidden=false;
 if(!user){$("status").textContent="";return}
 try{
  const admin=await getDocFromServer(doc(db,"admins",user.email||""));
  if(!admin.exists()||admin.data().active!==true||admin.data().uid!==user.uid)throw Error("Administrator UID not authorized");
  if(epoch!==mine||auth.currentUser?.uid!==user.uid)return;
  authorized=user.uid;$("login").hidden=true;$("authorized").hidden=false;$("status").textContent="Administrator access confirmed.";
 }catch(e){if(epoch===mine)$("status").textContent=e.message}
});
$("login").onsubmit=async e=>{e.preventDefault();try{await signInWithEmailAndPassword(auth,$("email").value,$("password").value)}catch{$("status").textContent="Login failed"}finally{$("password").value=""}};
$("check").onclick=async()=>{
 if(!authorized||auth.currentUser?.uid!==authorized)return;
 const uid=authorized,mine=epoch;clear();$("check").disabled=true;$("status").textContent="Checking server data…";
 try{
  const state=await control();
  if(!state.draftYear||state.publishing)throw Error("No unlocked next-season draft prepared");
  const [livePlayers,draftPlayers,publicPeople,privatePeople]=await Promise.all([all("players"),all("seasonDrafts",state.draftYear,"players"),all("people"),all("seasonDrafts",state.draftYear,"people")]);
  if(JSON.stringify(state)!==JSON.stringify(await control()))throw Error("Season control changed during check; retry.");
  const input={state,livePlayers,draftPlayers,publicPeople,privatePeople};
  const result=buildReadinessReport(input);
  const review=await reviewFingerprint(input);
  if(epoch!==mine||auth.currentUser?.uid!==uid)return;
  $("overview").textContent=result.readyCount+"/"+result.count+" participating "+state.draftYear+" lists ready";
  $("coverage").textContent=result.inactiveCount+" inactive private lists · "+result.problems.length+" release issues";
  $("parity").textContent=state.activeYear===LEGACY_YEAR?(result.parity.length?result.parity.length+" legacy scoreboard discrepancies — review required":"Legacy 2026 scorer/member comparison: no discrepancies"):"Legacy comparison not applicable";
  $("budget").textContent="Estimated atomic writes: "+result.estimatedWrites+" / 450 (conservative release limit)";
  for(const p of result.participantRows)row($("players"),[p.name,p.approved+"/"+p.count,p.issues.length?p.issues.join("; "):"Ready"]);
  for(const reason of result.problems.length?result.problems:["No release problems detected by these checks. Official results and final backup still require verification."]){const li=document.createElement("li");li.textContent=reason;$("issues").append(li)}
  for(const r of result.closingPreview.ranking)row($("scores"),[r.rank,r.name,r.totalScore,r.hits]);
  $("first").textContent="Proposed First Blood: "+(result.closingPreview.firstBlood.map(p=>p.playerName+" — "+p.name+" ("+p.date+")").join("; ")||"None");
  $("flags").textContent=state.activeYear===LEGACY_YEAR?"Legacy root First Blood flags: "+(livePlayers.filter(p=>p.firstBlood===true).map(p=>p.name).join("; ")||"None recorded"):"";
  $("result").hidden=false;$("status").textContent="Checked "+new Date().toLocaleString()+". Review ID: "+review.slice(0,12)+". No data changed.";
 }catch(e){if(epoch===mine)$("status").textContent=e.message}
 finally{if(epoch===mine)$("check").disabled=false}
};
