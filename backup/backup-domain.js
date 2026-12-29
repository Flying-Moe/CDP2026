// Portable typed Firestore game-data export. Encryption and integrity use Web Crypto.
// Values encoded as tagged nodes to avoid ambiguous maps and preserve special Firestore types.
export function encodeValue(value, types) {
  if(value===null)return ["null"];
  if(typeof value==="string"||typeof value==="boolean")return [typeof value,value];
  if(typeof value==="number")return ["number",Object.is(value,-0)?"-0":String(value)];
  if(value instanceof types.Timestamp)return ["timestamp",value.seconds,value.nanoseconds];
  if(value instanceof types.GeoPoint)return ["geo",value.latitude,value.longitude];
  if(value instanceof types.Bytes)return ["bytes",value.toBase64()];
  if(value instanceof types.DocumentReference)return ["reference",value.path];
  if(Array.isArray(value))return ["array",value.map(v=>encodeValue(v,types))];
  if(value && Object.getPrototypeOf(value)===Object.prototype)return ["map",Object.keys(value).sort().map(k=>[k,encodeValue(value[k],types)])];
  throw Error("Unsupported Firestore value; export stopped instead of losing data");
}
export function decodeValue(node,types,ref){
  const [tag,a,b]=node;
  if(tag==="null")return null;
  if(tag==="string"||tag==="boolean")return a;
  if(tag==="number")return Number(a);
  if(tag==="timestamp")return new types.Timestamp(a,b);
  if(tag==="geo")return new types.GeoPoint(a,b);
  if(tag==="bytes")return types.Bytes.fromBase64String(a);
  if(tag==="reference")return ref(a);
  if(tag==="array")return a.map(v=>decodeValue(v,types,ref));
  if(tag==="map")return Object.fromEntries(a.map(([k,v])=>[k,decodeValue(v,types,ref)]));
  throw Error("Unsupported backup tag");
}
const bytes=s=>new TextEncoder().encode(s);
const hex=v=>Array.from(new Uint8Array(v),b=>b.toString(16).padStart(2,"0")).join("");
const unhex=s=>Uint8Array.from(s.match(/../g)||[],v=>parseInt(v,16));
export async function checksum(value){
 return hex(await crypto.subtle.digest("SHA-256",bytes(JSON.stringify(value))));
}
const iterations=600000;
async function keyFor(passphrase,salt,usage){
 const material=await crypto.subtle.importKey("raw",bytes(passphrase),"PBKDF2",false,["deriveKey"]);
 return crypto.subtle.deriveKey({name:"PBKDF2",salt,iterations,hash:"SHA-256"},material,{name:"AES-GCM",length:256},false,[usage]);
}
export async function encryptBackup(payload,passphrase){
 if(passphrase.length<16)throw Error("Use a strong passphrase of at least 16 characters, kept separately.");
 const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
 const key=await keyFor(passphrase,salt,"encrypt");
 const data=await crypto.subtle.encrypt({name:"AES-GCM",iv},key,bytes(JSON.stringify(payload)));
 return {format:"cdp-game-backup-v1",kdf:"PBKDF2-SHA256",iterations,cipher:"AES-256-GCM",salt:hex(salt),iv:hex(iv),ciphertext:hex(data)};
}
export async function decryptBackup(envelope,passphrase){
 if(envelope.format!=="cdp-game-backup-v1"||envelope.iterations!==iterations||envelope.kdf!=="PBKDF2-SHA256"||envelope.cipher!=="AES-256-GCM")throw Error("Unsupported backup format");
 const key=await keyFor(passphrase,unhex(envelope.salt),"decrypt");
 const data=await crypto.subtle.decrypt({name:"AES-GCM",iv:unhex(envelope.iv)},key,unhex(envelope.ciphertext));
 const p=JSON.parse(new TextDecoder().decode(data));
 if(await checksum(p.documents)!==p.sha256)throw Error("Backup integrity check failed");
 return p;
}
