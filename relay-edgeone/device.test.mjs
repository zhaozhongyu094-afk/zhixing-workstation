import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash, generateKeyPairSync, randomBytes, sign} from 'node:crypto';
import {handleDevice} from './cloud-functions/devices.js';

const base='https://example.test/api/device';
const admin=randomBytes(32).toString('base64url');
const keys=generateKeyPairSync('rsa',{modulusLength:2048,publicExponent:65537});
const publicDer=keys.publicKey.export({type:'spki',format:'der'});
const id=createHash('sha256').update(publicDer).digest('hex');
const register={action:'register',name:'Test phone',publicKey:publicDer.toString('base64url')};
const envelope={format:'zhixing-sealed-v1',nonce:'n'.repeat(16),ciphertext:'c'.repeat(44)};
const wrapped=randomBytes(256).toString('base64url');

function fixture() {
  const data=new Map();
  const store={
    async get(key,options) {
      assert.deepEqual(options,{type:'json',consistency:'strong'});
      return data.has(key)?JSON.parse(data.get(key)):null;
    },
    async set(key,text) { data.set(key,text); },
    async delete(key) { data.delete(key); },
    async list({prefix}) { return {blobs:Array.from(data.keys()).filter(k=>k.startsWith(prefix)).map(key=>({key}))}; },
  };
  async function call(method,query='',body,headers={}) {
    const req=new Request(base+query,{method,headers,body:body===undefined?undefined:JSON.stringify(body)});
    const reply=await handleDevice(req,()=>store,admin);
    assert.equal(reply.headers.get('cache-control'),'private, no-store');
    return reply;
  }
  const owner=body=>call('POST','',body,{Authorization:'Bearer '+admin});
  const write=(op,body)=>call('PUT','?op='+op,body,{Authorization:'Bearer '+admin});
  const read=(query,seconds=Math.floor(Date.now()/1000))=>{
    const signature=sign('sha256',Buffer.from(['ZX2','GET','/api/device'+query,id,seconds].join('\n')),keys.privateKey);
    return call('GET',query,undefined,{'X-ZX-Device':id,'X-ZX-Time':String(seconds),'X-ZX-Signature':signature.toString('base64url')});
  };
  async function enroll() {
    const response=await call('POST','',register);
    assert.equal(response.status,200);
    return response.json();
  }
  async function approve() {
    await enroll();
    const reply=await owner({action:'approve',id,wrappedKey:wrapped});
    assert.equal(reply.status,200);
    return reply.json();
  }
  return {call,owner,read,write,enroll,approve,store,data};
}

test('pairing shows a matching fingerprint and keeps contact details and the key envelope private',async()=>{
  const f=fixture();
  const pending=await f.enroll();
  assert.equal(pending.id,id);assert.equal(pending.code,id.slice(0,12));assert.equal(pending.state,'pending');
  assert.deepEqual(Object.keys(pending).sort(),['code','created','id','name','state']);
  assert.equal((await f.read('?op=status')).status,200);
  assert.equal((await f.read('?op=data')).status,401);
  assert.equal((await f.read('?op=release')).status,401);
  assert.equal((await f.read('?op=wiki&part=head')).status,401);
  assert.equal((await f.call('POST','',{action:'list'})).status,401);
  assert.equal((await f.call('POST','',{action:'approve',id,wrappedKey:wrapped})).status,401);
  assert.equal((await f.call('PUT','?op=data',envelope)).status,401);
  assert.equal((await f.call('GET','?op=status')).status,401);
  const invalidSignature={'X-ZX-Device':id,'X-ZX-Time':String(Math.floor(Date.now()/1000)),
    'X-ZX-Signature':Buffer.alloc(256).toString('base64url')};
  assert.equal((await f.call('GET','?op=status',undefined,invalidSignature)).status,401);
  const waiting=(await (await f.owner({action:'list'})).json()).devices;
  assert.equal(waiting.length,1);assert.equal(waiting[0].publicKey,register.publicKey);
  assert.equal((await f.owner({action:'approve',id,wrappedKey:'invalid'})).status,400);
  const approved=await f.approve();
  assert.deepEqual(Object.keys(approved).sort(),['code','created','id','name','state']);
  assert.equal(approved.state,'active');assert.equal(approved.created,pending.created);
  assert.deepEqual(await f.enroll(),approved);
  const state=await (await f.read('?op=status')).json();
  assert.equal(state.wrappedKey,wrapped);
  const list=(await (await f.owner({action:'list'})).json()).devices;
  assert.deepEqual(list,[approved]);
  assert.equal((await f.read('?op=status',Math.floor(Date.now()/1000)-360)).status,401);
  assert.equal((await f.read('?op=status',Math.floor(Date.now()/1000)+360)).status,401);
});

test('authorized resources stay separate and known revisions return an empty response',async()=>{
  const f=fixture();await f.approve();
  assert.equal((await f.read('?op=data')).status,404);
  assert.equal((await f.write('data',{...envelope,localNote:'private fixture'})).status,204);
  assert.equal((await f.write('release',{manifest:'signed-manifest-fixture',apk:'YXBw',ignored:'private fixture'})).status,204);
  assert.equal((await f.write('upgrade',envelope)).status,204);
  assert.equal((await f.read('?op=upgrade')).status,400);
  await f.store.set('wiki-head.json',JSON.stringify(envelope));
  await f.store.set('wiki-5-b-2.json',JSON.stringify(envelope));
  const revision=createHash('sha256').update(envelope.ciphertext).digest('hex');
  for(const query of ['?op=data','?op=wiki&part=head','?op=wiki&part=5-b-2']){
    assert.deepEqual(await (await f.read(query)).json(),envelope);
    const empty=await f.read(query+'&known='+revision);
    assert.equal(empty.status,204);assert.equal(await empty.text(),'');
  }
  assert.equal((await f.read('?op=wiki&part=8-a-0')).status,400);
  const release=await (await f.read('?op=release')).json();
  assert.deepEqual(Object.keys(release).sort(),['apk','manifest','revision']);
  assert.equal((await f.read('?op=release&known='+release.revision)).status,204);
  assert.equal((await f.owner({action:'cutover'})).status,204);
  assert.equal(f.data.get('legacy-upgrade-only'),'1');
});

test('revocation supersedes old pending and active copies on every read and approval',async()=>{
  const f=fixture();await f.approve();
  const old=f.data.get('device-accounts/'+id);
  const result=await (await f.owner({action:'revoke',id})).json();
  assert.equal(result.state,'revoked');
  // Simulate stale independent object versions. The durable revocation record still has priority.
  f.data.set('device-accounts/'+id,old);
  assert.equal((await f.enroll()).state,'revoked');
  for(const query of ['?op=status','?op=data','?op=wiki&part=head','?op=release'])
    assert.equal((await f.read(query)).status,403);
  assert.equal((await f.owner({action:'approve',id,wrappedKey:wrapped})).status,409);
  const list=(await (await f.owner({action:'list'})).json()).devices;
  assert.deepEqual(list,[result]);
});

test('legacy candidates must be current pending requests, the desktop validates their proof',async()=>{
  const f=fixture();
  const legacy=()=>f.owner({action:'legacyCandidate'}).then(r=>r.json());
  assert.deepEqual(await legacy(),{device:null});
  const migrationProof='a'.repeat(64);
  const pending=await (await f.call('POST','',{...register,migrationProof})).json();
  assert.equal(pending.migrationProof,undefined);
  assert.equal((await f.call('POST','',{action:'legacyCandidate'})).status,401);
  const candidate=(await legacy()).device;
  assert.equal(candidate.id,id);assert.equal(candidate.migrationProof,migrationProof);
  const key='device-pending/'+id.slice(0,2);
  await f.store.set(key,JSON.stringify({...candidate,created:new Date(Date.now()-25*3600000).toISOString()}));
  assert.deepEqual(await legacy(),{device:null});
  assert.equal((await f.read('?op=status')).status,404);
  assert.deepEqual((await (await f.owner({action:'list'})).json()).devices,[]);
  assert.equal((await f.owner({action:'approve',id,wrappedKey:wrapped})).status,404);
  await f.call('POST','',{...register,migrationProof});
  await f.approve();
  assert.deepEqual(await legacy(),{device:null});
  await f.owner({action:'revoke',id});
  assert.deepEqual(await legacy(),{device:null});
});

test("image chunks and head require active signed reads and owner writes",async()=>{
  const f=fixture();await f.enroll();
  assert.equal((await f.read('?op=images&part=head')).status,401);
  await f.approve();
  for(const part of ['head','a-0','b-999']){
    const route='?op=images&part='+part;
    assert.equal((await f.write("images&part="+part,envelope)).status,204);
    assert.deepEqual(await (await f.read(route)).json(),envelope);
  }
  assert.equal((await f.write('images&part=../private',envelope)).status,400);
  await f.owner({action:'revoke',id});assert.equal((await f.read('?op=images&part=head')).status,403);
});
