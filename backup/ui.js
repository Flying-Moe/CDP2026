import {auth,db} from "../firebase.js";
import {signInWithEmailAndPassword,onAuthStateChanged} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js";
import {doc,getDocFromServer} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";
import {buildEncryptedGameBackup} from "./game-backup.js";
const $=id=>document.getElementById(id);
let authorized=null;
onAuthStateChanged(auth,async user=>{
 authorized=null;$("export").hidden=true;$("login").hidden=false;
 if(!user)return;
 try{
  const admin=await getDocFromServer(doc(db,"admins",user.email||""));
  if(!admin.exists()||admin.data().active!==true||admin.data().uid!==user.uid)throw Error("Administrator UID not authorized");
  if(auth.currentUser?.uid!==user.uid)return;
  authorized=user.uid;$("login").hidden=true;$("export").hidden=false;$("status").textContent="Administrator access confirmed.";
 }catch(e){$("status").textContent=e.message}
});
$("login").onsubmit=async e=>{
 e.preventDefault();try{await signInWithEmailAndPassword(auth,$("email").value,$("password").value)}catch{$("status").textContent="Login failed"}finally{$("password").value=""}
};
$("export").onsubmit=async e=>{
 e.preventDefault();if(!authorized||auth.currentUser?.uid!==authorized)return;
 const uid=authorized,pass=$("pass").value;
 if(pass!==$("repeat").value){$("status").textContent="Passphrases do not match.";return}
 $("download").disabled=true;$("status").textContent="Reading and verifying. Please pause game edits.";
 try{
  const result=await buildEncryptedGameBackup(db,pass,{stage2:$("stage2").checked});
  if(auth.currentUser?.uid!==uid)throw Error("Session changed; no backup downloaded");
  const url=URL.createObjectURL(new Blob([JSON.stringify(result.envelope)],{type:"application/json"}));
  const a=document.createElement("a");a.href=url;a.download="cdp-game-backup-"+new Date().toISOString().replace(/[:.]/g,"-")+".encrypted.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  $("status").textContent="Encrypted backup created and integrity checked: "+result.documentCount+" documents. SHA-256 "+result.sha256+". Keep file and passphrase safe.";
 }catch(e){$("status").textContent=e.message}
 finally{$("pass").value="";$("repeat").value="";$("download").disabled=false}
};
