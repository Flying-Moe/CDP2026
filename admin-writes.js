// Every public admin mutation from 2027 must carry its loaded season and a server timestamp.
// Firestore rules reject pre-rollover UI code, stale tabs, and direct legacy writes.
import { addDoc as firebaseAdd, setDoc as firebaseSet, updateDoc as firebaseUpdate, writeBatch as firebaseBatch, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";
import { assertEditableSeason, seasonYear, isDraft } from "./season-store.js";
import { LEGACY_YEAR } from "./season-domain.js";
const publicCollections=new Set(["players","people","deaths"]);
function scope(ref) {
 const parts=ref.path.split("/");
 if(publicCollections.has(parts[0])&&parts.length<=2)return "public";
 if(parts[0]==="seasonDrafts"&&parts[1]===seasonYear)return "draft";
 throw new Error("Unrecognized game write target");
}
function stamped(ref,data){
 const type=scope(ref);
 if((type==="public"&&isDraft())||(type==="draft"&&!isDraft()))throw new Error("Wrong season write target");
 // Preserve 2026 legacy schema and the existing Stage1 private intake contract.
 return type==="public"&&Number(seasonYear)>Number(LEGACY_YEAR)?
   {...data,lastEditSeason:seasonYear,lastEditAt:serverTimestamp()}:data;
}
export async function addDoc(ref,data){await assertEditableSeason();return firebaseAdd(ref,stamped(ref,data))}
export async function setDoc(ref,data,options){await assertEditableSeason();return options?firebaseSet(ref,stamped(ref,data),options):firebaseSet(ref,stamped(ref,data))}
export async function updateDoc(ref,data){await assertEditableSeason();return firebaseUpdate(ref,stamped(ref,data))}
export async function deleteDoc(){throw new Error("Permanent game-data deletion is disabled; deactivate or review instead")}
export function writeBatch(db){
 const batch=firebaseBatch(db),year=seasonYear;
 const result={
  update(ref,data){batch.update(ref,stamped(ref,data));return result},
  set(ref,data,options){const value=stamped(ref,data);if(options)batch.set(ref,value,options);else batch.set(ref,value);return result},
  delete(){throw new Error("Permanent game-data deletion is disabled")},
  async commit(){if(seasonYear!==year)throw new Error("Season changed; reload Admin");await assertEditableSeason();return batch.commit()}
 };
 return result;
}
