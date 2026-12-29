// Only the existing Firebase configuration is reused. No changes to the live app.
import {db,auth} from "../firebase.js";
import {signInWithEmailAndPassword,signOut,onAuthStateChanged} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js";
import {collection,doc,getDocFromServer,getDocsFromServer,runTransaction} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";
import {YEAR,LIMIT,CONTROL,normalizeName,emptyEntry,parseList,resolvePick,duplicatePick,validControl,listStatus,validateInput} from "./draft-intake-domain.js";

const $=id=>document.getElementById(id);
const control=doc(db,"seasonControl","current");
const livePlayers=collection(db,"players"), livePeople=collection(db,"people");
const players=collection(db,"seasonDrafts",YEAR,"players"),people=collection(db,"seasonDrafts",YEAR,"people");
let currentUser=null, authorized=false, busy=false, state=null, selected=null, revision=0, entry=null, epoch=0;
function message(s){$("status").textContent=String(s||"")}
function protectedUI(show){$("admin").hidden=!show;$("login").hidden=show}
function docs(snap,source){return snap.docs.map(d=>({...d.data(),id:d.id,source}))}
async function run(fn){
 if(busy||!authorized)return;
 const token=epoch;busy=true;$("working").disabled=true;
 try{await fn();if(token!==epoch)throw Error("Session changed; reload")}
 catch(e){if(token===epoch)message(e.message||"Operation failed")}
 finally{busy=false;$("working").disabled=false;}
}
function requireAuth(){if(!authorized||!currentUser||auth.currentUser?.uid!==currentUser.uid)throw Error("Administrator login required")}
async function readState(){
 requireAuth();
 const snap=await getDocFromServer(control);state=snap.exists()?snap.data():null;
 if(state&&!validControl(state))throw Error("2027 draft is not open; this page is intentionally disabled.");
 return state;
}
async function requireOpen(){if(!await readState())throw Error("Prepare private draft first")}
async function prepare(){
 requireAuth();
 const live=docs(await getDocsFromServer(livePlayers),"live");
 if(live.some(p=>p.entries?.[YEAR]))throw Error("Unexpected public 2027 entry; stop and audit before importing.");
 await runTransaction(db,async tx=>{
  const s=await tx.get(control);
  if(s.exists()){if(!validControl(s.data()))throw Error("Draft is not open");return}
  tx.set(control,CONTROL);
 });
 let created=0;
 for(const p of live){
  const wasActive=!!p.entries?.["2026"]&&p.entries["2026"].active!==false&&p.active!==false;
  const ref=doc(players,p.id);
  const added=await runTransaction(db,async tx=>{
   const s=await tx.get(ref);
   if(s.exists())return false;
   tx.set(ref,{name:p.name,entries:{[YEAR]:emptyEntry(wasActive)},revision:0});
   return true;
  });
  if(added)created++;
 }
 await refreshPlayers();message("Private draft ready. "+created+" empty lists added; existing lists preserved.");
}
async function refreshPlayers(prefer=selected){
 await readState();
 if(!state){$("editor").hidden=true;$("overview").textContent="Not prepared";return}
 const list=docs(await getDocsFromServer(players),"draft").sort((a,b)=>a.name.localeCompare(b.name));
 const sel=$("player");sel.replaceChildren();
 let ready=0,active=0;
 for(const p of list){
  const e=p.entries?.[YEAR],s=listStatus(e);
  if(e?.active!==false){active++;if(s.ready)ready++}
  const opt=document.createElement("option");opt.value=p.id;
  opt.textContent=p.name+" ("+s.approved+"/"+LIMIT+" approved"+(e?.active===false?", inactive":"")+")";
  sel.append(opt)
 }
 $("overview").textContent=ready+"/"+active+" participating players ready";
 $("editor").hidden=false;
 selected=list.some(p=>p.id===prefer)?prefer:list[0]?.id||null;
 if(selected)sel.value=selected;
 await loadSelected();
}
async function loadSelected(){
 $("raw-list").value="";$("pick-rows").replaceChildren();
 if(!selected){entry=null;$("list-status").textContent="No player selected";return}
 const snap=await getDocFromServer(doc(players,selected));
 if(!snap.exists())throw Error("Draft player no longer exists");
 entry=snap.data().entries[YEAR];revision=snap.data().revision??0;
 render();
}
function render(){
 const s=listStatus(entry);
 $("list-status").textContent=s.approved+"/"+LIMIT+" approved · "+s.total+" entered · "+(entry.active===false?"Inactive":s.ready?"Ready":"Pending");
 $("toggle-active").textContent=entry.active===false?"Activate list":"Deactivate list";
 const body=$("pick-rows");body.replaceChildren();
 for(const p of entry.picks||[]){
  const tr=document.createElement("tr"), name=document.createElement("input"), birth=document.createElement("input"), status=document.createElement("td"), actions=document.createElement("td");
  name.value=p.normalizedName||p.raw||"";name.maxLength=200;
  birth.type="date";birth.value=p.birthDate||"";
  for(const field of [name,birth]){const td=document.createElement("td");td.append(field);tr.append(td)}
  status.textContent=p.status==="approved"?"Approved":"Pending";status.className=p.status==="approved"?"good":"pending";
  const save=document.createElement("button"),remove=document.createElement("button");
  save.textContent="Approve";remove.textContent="Remove";
  save.onclick=()=>run(async()=>{await approve(p.id,name.value,birth.value);await refreshPlayers();message("Pick approved.")});
  remove.onclick=()=>run(async()=>{if(!confirm("Remove this private pick?"))return;await mutate(e=>({...e,picks:e.picks.filter(x=>x.id!==p.id)}));await refreshPlayers();message("Pick removed.")});
  actions.append(save,remove);tr.append(status,actions);body.append(tr);
 }
}
async function mutate(fn,identity=null){
 requireAuth();await requireOpen();if(!selected)throw Error("Select a player first");
 const ref=doc(players,selected),expected=revision;
 await runTransaction(db,async tx=>{
  const snap=await tx.get(ref);
  if(!snap.exists())throw Error("Player draft is missing");
  const data=snap.data();
  if((data.revision??0)!==expected)throw Error("List changed in another session. Refresh before editing.");
  let linked=identity?.person||null;
  if(identity){
   const ps=await tx.get(identity.ref);
   if(identity.create){
    if(ps.exists()){
     const d=ps.data();if(normalizeName(d.nameNormalized||d.name)!==normalizeName(linked.name)||d.birthDate!==linked.birthDate)throw Error("Private celebrity identity conflict");
     linked={...d,id:identity.ref.id};
    }else{tx.set(identity.ref,{name:linked.name,nameNormalized:linked.nameNormalized,birthDate:linked.birthDate,deathDate:"",createdAt:new Date().toISOString()});linked={...linked,id:identity.ref.id}}
   }else{
    if(!ps.exists())throw Error("Canonical identity changed. Refresh.");
    const d=ps.data();
    if(d.birthDate!==linked.birthDate||String(d.deathDate||"")!==String(linked.deathDate||""))throw Error("Canonical dates changed. Refresh.");
    linked={...d,id:identity.ref.id};
   }
  }
  const next=fn(structuredClone(data.entries[YEAR]),linked);
  if(next.picks.length>LIMIT)throw Error("Maximum 20 picks");
  tx.update(ref,{["entries."+YEAR]:next,revision:expected+1});
 });
 await loadSelected();
}
async function privatePersonId(person){
 const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(person.nameNormalized+"|"+person.birthDate));
 return "draft-"+Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
}
async function approve(id,name,birth,{allowNew=true,confirmNew=true}={}){
 await requireOpen();validateInput(name,birth);
 if(duplicatePick(entry.picks,id,name,null))throw Error("Duplicate name in this player list.");
 const [pub,priv]=await Promise.all([getDocsFromServer(livePeople),getDocsFromServer(people)]);
 const resolution=resolvePick(name,birth,docs(pub,"live"),docs(priv,"draft"));
 let identity;
 if(resolution.kind==="new"){
  if(!allowNew)throw Error("New celebrity needs individual approval and a verified birth date.");
  if(confirmNew&&!confirm("Create private celebrity "+name.trim()+" with birth date "+birth+"?"))throw Error("Approval cancelled.");
  identity={create:true,person:resolution.person,ref:doc(people,await privatePersonId(resolution.person))};
 }else{
  const p=resolution.person;identity={create:false,person:p,ref:doc(p.source==="live"?livePeople:people,p.id)};
 }
 await mutate((e,person)=>{
  if(duplicatePick(e.picks,id,person.name,person.id))throw Error("Duplicate celebrity in this player list.");
  return {...e,picks:e.picks.map(p=>p.id===id?{...p,normalizedName:person.name,personId:person.id,birthDate:person.birthDate,deathDate:person.deathDate||"",status:"approved"}:p)}
 },identity);
}
$("login-form").onsubmit=async ev=>{ev.preventDefault();message("Signing in…");try{await signInWithEmailAndPassword(auth,$("email").value.trim(),$("password").value);$("password").value=""}catch{message("Login failed.")}};
$("logout").onclick=async()=>{await signOut(auth);location.reload()};
onAuthStateChanged(auth,async user=>{
 const token=++epoch;authorized=false;currentUser=user;entry=null;selected=null;state=null;protectedUI(false);$("pick-rows").replaceChildren();$("player").replaceChildren();$("raw-list").value="";
 if(!user){message("");return}
 try{
  const admin=await getDocFromServer(doc(db,"admins",user.email||""));
  if(!admin.exists()||admin.data().active!==true||admin.data().uid!==user.uid)throw Error("Private intake is not authorized. The active admin document must contain the matching Firebase Authentication UID.");
  if(token!==epoch)return;
  authorized=true;$("user").textContent="Logged in as Grim Reaper";protectedUI(true);await refreshPlayers();message("Private administrator access confirmed.");
 }catch(e){if(token===epoch){authorized=false;protectedUI(false);message(e.message)}}
});
$("prepare").onclick=()=>run(prepare);
$("refresh").onclick=()=>run(async()=>{await refreshPlayers();message("Refreshed.")});
$("player").onchange=()=>run(async()=>{selected=$("player").value;await loadSelected()});
$("add-player").onclick=()=>run(async()=>{
 await requireOpen();const name=$("new-player").value.trim();if(!name||name.length>100)throw Error("Enter a player name.");
 const [draft,live]=await Promise.all([getDocsFromServer(players),getDocsFromServer(livePlayers)]);
 if(docs(draft,"draft").some(p=>normalizeName(p.name)===normalizeName(name)))throw Error("Player already exists in draft.");
 const matches=docs(live,"live").filter(p=>normalizeName(p.name)===normalizeName(name));
 if(matches.length>1)throw Error("Ambiguous existing player identity.");
 const ref=matches.length?doc(players,matches[0].id):doc(players);
 await runTransaction(db,async tx=>{const s=await tx.get(ref);if(s.exists())throw Error("Draft already exists");tx.set(ref,{name:matches[0]?.name||name,entries:{[YEAR]:emptyEntry()},revision:0})});
 $("new-player").value="";await refreshPlayers(ref.id);message("Private player added.");
});
$("toggle-active").onclick=()=>run(async()=>{if(!entry)return;await mutate(e=>({...e,active:e.active===false}));await refreshPlayers();message("Private participation updated.")});
$("import").onclick=()=>run(async()=>{
 if(!entry)throw Error("Select a player first");
 const picks=parseList($("raw-list").value);if(!picks.length)throw Error("Paste at least one name.");
 if(entry.picks.length&&!confirm("Replace this private list? Existing approved picks will be cleared."))return;
 await mutate(e=>({...e,picks}));await refreshPlayers();message(picks.length+" names imported as pending.");
});
$("approve-all").onclick=()=>run(async()=>{
 if(!entry)throw Error("Select a player first");
 if(!confirm("Approve all pending picks with existing, unambiguous canonical identities? Unknown celebrities still require individual approval."))return;
 const pending=entry.picks.filter(p=>p.status!=="approved"),errors=[];
 for(const p of pending){try{await approve(p.id,p.normalizedName,p.birthDate,{allowNew:false})}catch(e){errors.push(p.normalizedName+": "+e.message)}}
 await refreshPlayers();message(errors.length?"Remaining picks need review:\n"+errors.join("\n"):"All valid existing identities approved.");
});
