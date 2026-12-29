import {collection,doc,getDocFromServer,getDocsFromServer,Timestamp,GeoPoint,Bytes,DocumentReference} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";
import {encodeValue,checksum,encryptBackup,decryptBackup} from "./backup-domain.js";
const types={Timestamp,GeoPoint,Bytes,DocumentReference};
const controlPath="seasonControl/current";
// Explicit known schema: gameplay and admin authorization documents only.
// Analytics, Authentication accounts, security rules, indexes and unknown paths are not exported.
export async function collectGameDocuments(db,{stage2=false}={}){
 const ctrl=await getDocFromServer(doc(db,controlPath));
 const state=ctrl.exists()?ctrl.data():{activeYear:"2026",draftYear:null};
 if(!/^20\d\d$/.test(state.activeYear)||state.draftYear && !/^20\d\d$/.test(state.draftYear))throw Error("Unexpected season control");
 const paths=["players","people","deaths","admins"];
 if(stage2){
  paths.push("seasonArchives");
  for(let y=2026;y<=Math.max(Number(state.activeYear)+1,Number(state.draftYear)||0);y++){
   paths.push("seasonArchives/"+y+"/players","seasonDrafts/"+y+"/players","seasonDrafts/"+y+"/people");
  }
 }else{
  if(state.activeYear!=="2026" || state.draftYear && state.draftYear!=="2027")throw Error("Stage 1 export requires the original 2026/2027 control state");
  paths.push("seasonDrafts/2027/players","seasonDrafts/2027/people");
 }
 const snapshots=await Promise.all(paths.map(path=>getDocsFromServer(collection(db,path))));
 const docs=snapshots.flatMap(s=>s.docs.map(d=>({path:d.ref.path,value:encodeValue(d.data(),types)})));
 if(ctrl.exists())docs.push({path:controlPath,value:encodeValue(ctrl.data(),types)});
 return docs.sort((a,b)=>a.path.localeCompare(b.path));
}
export async function buildEncryptedGameBackup(db,passphrase,options={}){
 // Two matching server reads are evidence of stability, not an atomic full-database snapshot.
 const first=await collectGameDocuments(db,options),sha256=await checksum(first);
 const second=await collectGameDocuments(db,options);
 if(sha256!==await checksum(second))throw Error("Game data changed during export. Ask Grim Reaper to pause edits and retry.");
 const payload={schema:"cdp-known-game-documents-v1",stage2:!!options.stage2,createdAt:new Date().toISOString(),projectId:db.app.options.projectId,sha256,documents:first};
 const envelope=await encryptBackup(payload,passphrase);
 const verified=await decryptBackup(envelope,passphrase);
 if(verified.sha256!==sha256||verified.documents.length!==first.length)throw Error("Encrypted backup verification failed");
 return {envelope,documentCount:first.length,sha256};
}
