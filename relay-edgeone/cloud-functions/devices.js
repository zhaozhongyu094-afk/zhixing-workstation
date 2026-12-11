import { createPublicKey, verify, createHash as deviceHash, timingSafeEqual as sameBytes } from 'node:crypto';

const reads = {type:'json', consistency:'strong'};
const privateHeaders = {'Cache-Control':'private, no-store','Content-Type':'application/json','X-Content-Type-Options':'nosniff'};
const idPattern = /^[0-9a-f]{64}$/;
const tokenPatternV2 = /^[\w-]{43}$/;
const wrappedPattern = /^[\w-]{342}$/;
const pendingTTL = 24 * 3600 * 1000;
function send(code, value) {
  return new Response(value === undefined ? null : JSON.stringify(value), {status:code,headers:privateHeaders});
}
function accepted(req, secret) {
  const actual = Buffer.from(req.headers.get('Authorization') || '');
  const expected = Buffer.from('Bearer '+secret);
  return tokenPatternV2.test(secret || '') && actual.length === expected.length && sameBytes(actual,expected);
}
function publicRow(row, details = false) {
  const {id,name,created,state}=row;
  const result={id,name,created,state,code:id.slice(0,12)};
  if(details && state==='pending')Object.assign(result,{publicKey:row.publicKey,migrationProof:row.migrationProof});
  return result;
}
function activeKey(id){return 'device-accounts/'+id;}
function revokedKey(id){return 'device-revoked/'+id;}
function pendingKey(id){return 'device-pending/'+id.slice(0,2);}
function alivePending(row){return row && Date.now()-Date.parse(row.created)<pendingTTL;}
async function deviceRow(db,id) {
  const [revoked,active,pending]=await Promise.all([revokedKey(id),activeKey(id),pendingKey(id)].map(k=>db.get(k,reads)));
  if(revoked)return revoked;
  if(active)return active;
  return alivePending(pending) && pending.id===id ? pending : null;
}
async function parsed(req,limit) {
  if(Number(req.headers.get('Content-Length'))>limit)throw new RangeError();
  let raw;
  if(typeof req.body==='string') raw=req.body;
  else if(ArrayBuffer.isView(req.body))raw=Buffer.from(req.body.buffer,req.body.byteOffset,req.body.byteLength).toString('utf8');
  else if(req.body?.[Symbol.asyncIterator]){
    let size=0;const pieces=[];
    for await(const piece of req.body){const b=Buffer.from(piece);size+=b.length;if(size>limit)throw new RangeError();pieces.push(b);}
    raw=Buffer.concat(pieces).toString('utf8');
  }else if(typeof req.text==='function')raw=await req.text();
  else if(typeof req.json==='function')raw=JSON.stringify(await req.json());
  else raw=JSON.stringify(req.body);
  if(!raw || Buffer.byteLength(raw)>limit)throw new RangeError();
  return JSON.parse(raw);
}
function spki(text) {
  if(typeof text!=='string'||!/^[-_\w]{350,425}$/.test(text))throw new Error();
  const der=Buffer.from(text,'base64url'),key=createPublicKey({key:der,format:'der',type:'spki'});
  if(key.asymmetricKeyType!=='rsa'||key.asymmetricKeyDetails.modulusLength!==2048||
     key.asymmetricKeyDetails.publicExponent!==65537n||key.export({format:'der',type:'spki'}).toString('base64url')!==text)throw new Error();
  return key;
}
async function register(db,msg) {
  let key;try{key=spki(msg.publicKey);}catch{return send(400);}
  if(typeof msg.name!=='string'||!msg.name.trim()||msg.name.length>80||/[\u0000-\u001f]/.test(msg.name))return send(400);
  const id=deviceHash('sha256').update(key.export({type:'spki',format:'der'})).digest('hex');
  const row=await deviceRow(db,id);
  if(row)return send(200,publicRow(row));
  const slot=pendingKey(id),prev=await db.get(slot,reads);
  if(alivePending(prev) && prev.id!==id)return send(429);
  const pending={id,publicKey:msg.publicKey,name:msg.name.trim(),created:new Date().toISOString(),state:'pending'};
  if(idPattern.test(msg.migrationProof||''))pending.migrationProof=msg.migrationProof;
  await db.set(slot,JSON.stringify(pending));
  if(pending.migrationProof)await db.set('migration-candidate',JSON.stringify({id}));
  return send(200,publicRow(pending));
}
async function accounts(db) {
  const prefixes=['device-pending/','device-accounts/','device-revoked/'];
  const lists=await Promise.all(prefixes.map(prefix=>db.list({prefix,consistency:'strong'})));
  const keys=lists.flatMap(l=>l.blobs.map(b=>b.key));
  const rows=new Map();
  for(let i=0;i<keys.length;i+=12){
    for(const row of await Promise.all(keys.slice(i,i+12).map(k=>db.get(k,reads)))){
      if(row && (row.state!=='pending'||alivePending(row)))rows.set(row.id,publicRow(row,true));
    }
  }
  return Array.from(rows.values()).sort((a,b)=>b.created.localeCompare(a.created));
}
async function administer(db,msg) {
  if(msg.action==='list')return send(200,{devices:await accounts(db)});
  if(msg.action==='legacyCandidate'){
    const candidate=await db.get('migration-candidate',reads);
    const row=candidate && await deviceRow(db,candidate.id);
    return send(200,{device:row?.state==='pending'?publicRow(row,true):null});
  }
  if(msg.action==='cutover'){await db.set('legacy-upgrade-only','1');return send(204);}
  if(!idPattern.test(msg.id)||!['approve','revoke'].includes(msg.action))return send(400);
  const row=await deviceRow(db,msg.id);
  if(!row)return send(404);
  if(msg.action==='revoke'){
    const revoked={...publicRow(row),state:'revoked'};
    await db.set(revokedKey(row.id),JSON.stringify(revoked));
    await db.delete(activeKey(row.id));
    return send(200,publicRow(revoked));
  }
  if(row.state==='revoked')return send(409);
  if(row.state==='active')return send(200,publicRow(row));
  if(!wrappedPattern.test(msg.wrappedKey||''))return send(400);
  const active={id:row.id,name:row.name,created:row.created,publicKey:row.publicKey,state:'active',wrappedKey:msg.wrappedKey};
  await db.set(activeKey(row.id),JSON.stringify(active));
  return send(200,publicRow(active));
}
function journalKey(url) {
  const n=url.searchParams.get('page')||'';
  return /^(0|[1-9][0-9]{0,8})$/.test(n)?'history-v2/'+n+'.json':null;
}
async function signedRead(req,url,db) {
  const id=req.headers.get('X-ZX-Device')||'',stamp=req.headers.get('X-ZX-Time')||'',sig=req.headers.get('X-ZX-Signature')||'';
  if(!idPattern.test(id)||!/^\d{10}$/.test(stamp)||Math.abs(Date.now()/1000-Number(stamp))>300||!wrappedPattern.test(sig))return send(401);
  const row=await deviceRow(db,id);
  if(!row)return send(404);
  if(row.state==='revoked')return send(403);
  const message=['ZX2','GET',url.pathname+url.search,id,stamp].join('\n');
  if(!verify('sha256',Buffer.from(message),spki(row.publicKey),Buffer.from(sig,'base64url')))return send(401);
  const op=url.searchParams.get('op');
  if(op==='status')return send(200,{...publicRow(row),...(row.wrappedKey?{wrappedKey:row.wrappedKey}:{})});
  if(row.state!=='active')return send(401);
  let key;
  if(op==='data')key='daily-v2.json';
  else if(op==='release')key='release-v2.json';
  else if(op==='history')key=journalKey(url);
  else if(op==='images')key=imageKey(url);
  else if(op==='wiki'){
    const part=url.searchParams.get('part')||'';
    if(part==='head')key='wiki-head.json';
    else if(/^[0-7]-[ab]-(0|[1-9][0-9]{0,2})$/.test(part)&&Number(part.split('-')[2])<144)key='wiki-'+part+'.json';
  }
  if(!key)return send(400);
  const obj=await db.get(key,reads);
  if(!obj)return send(404);
  const rev=op==='release'?obj.revision:deviceHash('sha256').update(obj.ciphertext).digest('hex');
  return url.searchParams.get('known')===rev?send(204):send(200,obj);
}
function imageKey(url){
  const part=url.searchParams.get('part')||'';
  return /^(?:head|[ab]-(?:0|[1-9][0-9]{0,2}))$/.test(part)?'images-'+part+'.json':null;
}
export async function handleDevice(request,openStore,adminToken) {
  if(!tokenPatternV2.test(adminToken||''))return send(503);
  const url=new URL(request.url,'https://sync.nolansage.online');
  try{
    if(request.method==='GET')return await signedRead(request,url,openStore());
    if(!['POST','PUT'].includes(request.method))return send(405);
    const admin=accepted(request,adminToken);
    if(request.method==='PUT'&&!admin)return send(401);
    let body;
    try{body=await parsed(request,request.method==='PUT'?512*1024:4096);}
    catch(e){return send(e instanceof RangeError?413:400);}
    if(!body || typeof body!=='object')return send(400);
    const db=openStore();
    if(request.method==='POST'){
      if(body.action==='register')return await register(db,body);
      return admin?await administer(db,body):send(401);
    }
    const op=url.searchParams.get('op');
    if(op==='data'||op==='upgrade'||op==='history'||op==='images'){
      const key=op==='data'?'daily-v2.json':op==='upgrade'?'upgrade-v2.json':op==='images'?imageKey(url):journalKey(url);
      if(!key)return send(400);
      if(body.format!=='zhixing-sealed-v1'||!/^[-\w]{16}$/.test(body.nonce)||typeof body.ciphertext!=='string'||!/^[-\w]{22,}$/.test(body.ciphertext))return send(400);
      await db.set(key,JSON.stringify({format:body.format,nonce:body.nonce,ciphertext:body.ciphertext}));
    }else if(op==='release'){
      if(typeof body.manifest!=='string'||typeof body.apk!=='string'||body.apk.length<1)return send(400);
      await db.set('release-v2.json',JSON.stringify({manifest:body.manifest,apk:body.apk,revision:deviceHash('sha256').update(body.manifest).digest('hex')}));
    }else return send(400);
    return send(204);
  }catch{return send(503);}
}

export { accepted, accounts, deviceRow, parsed, send, spki };
