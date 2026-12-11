import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {route,wikiObject} from './cloud-functions/relay.js';
const DATA=new Map(),db={get:(k,options)=>{assert.deepEqual(options,{type:'text',consistency:'strong'});return DATA.get(k);},set:(k,v)=>DATA.set(k,v)};
const keys={read:'r'.repeat(43),write:'w'.repeat(43)};
const call=(method,token,body,openStore=()=>db)=>route(new Request('https://sync.nolansage.online/api/zhixing',{method,headers:token?{Authorization:'Bearer '+token}:{},body}),openStore,keys);
assert.equal((await call('GET')).status,401);
assert.equal((await call('GET',keys.write)).status,401);
assert.equal((await call('GET',keys.read)).status,404);
assert.equal((await call('PUT',keys.read,'{}')).status,401);
assert.equal((await call('PUT',keys.write,'invalid')).status,400);
assert.equal((await call('PUT',keys.write,'x'.repeat(512*1024+1))).status,413);
const data={format:'zhixing-sealed-v1',nonce:'a'.repeat(16),ciphertext:'a'.repeat(30)};
const serialized=JSON.stringify(data);
const writeHeaders=new Headers({Authorization:'Bearer '+keys.write});
const adapted=(body,methods={})=>route({method:'PUT',headers:writeHeaders,body,...methods},()=>db,keys);
const bytes=new TextEncoder().encode(serialized);
for(const body of [serialized,Buffer.from(bytes),bytes.buffer,Readable.from([bytes.subarray(0,7),bytes.subarray(7)])]){
  assert.equal((await adapted(body)).status,204);
}
assert.equal((await adapted(undefined,{arrayBuffer:async()=>bytes.buffer})).status,204);
assert.equal((await adapted(undefined,{json:async()=>data})).status,204);
assert.equal((await adapted('{')).status,400);
assert.equal((await adapted(Readable.from(['{}']))).status,400);
assert.equal((await adapted(Readable.from([Buffer.alloc(500*1024),Buffer.alloc(13*1024)]))).status,413);
assert.equal((await adapted('字'.repeat(180000))).status,413);
assert.equal((await call('PUT',keys.write,JSON.stringify({...data,shouldNeverPersist:'ignore'}))).status,204);
const response=await call('GET',keys.read);
assert.equal(response.headers.get('cache-control'),'private, no-store');
assert.deepEqual(await response.json(),data);
const unavailable = () => { throw new TypeError('Blob unavailable'); };
assert.equal((await call('GET',keys.read,undefined,unavailable)).status,503);
assert.equal((await call('PUT',keys.write,JSON.stringify(data),unavailable)).status,503);
assert.equal((await call('GET',undefined,undefined,unavailable)).status,401);
const unsupported=await call('DELETE',keys.write);
assert.equal(unsupported.status,405);
assert.equal(unsupported.headers.get('allow'),'GET, PUT');
assert.equal((await call('PUT',keys.write,JSON.stringify({...data,nonce:[data.nonce]}))).status,400);
assert.equal((await call('PUT',keys.write,JSON.stringify({...data,ciphertext:'a'.repeat(25)}))).status,400);
assert.equal((await route(new Request('https://sync.nolansage.online'),unavailable,{read:keys.read,write:keys.read})).status,503);
console.log('Relay behavior verified: authorized ciphertext only, separate scopes, size limits, no cache.');

for (const bad of ['8-a-0','0-c-0','0-a-144','../latest.json','0-a-01']) {
  assert.equal(wikiObject('https://example.test/api/wiki?part='+bad),null);
}
const obj=wikiObject('/api/wiki?part=7-b-143');
assert.equal(obj, 'wiki-7-b-143.json');
const snapshotBefore=db.get('latest.json',{type:'text',consistency:'strong'});
const wikiCall=(method,token,body)=>route(new Request('https://example.test/api/wiki?part=7-b-143',{
  method,headers:{Authorization:'Bearer '+token},body}),()=>db,keys,obj);
assert.equal((await wikiCall('GET',keys.write)).status,401);
assert.equal((await wikiCall('PUT',keys.read,serialized)).status,401);
assert.equal((await wikiCall('GET',keys.read)).status,404);
assert.equal((await wikiCall('PUT',keys.write,serialized)).status,204);
assert.deepEqual(await (await wikiCall('GET',keys.read)).json(),data);
assert.equal(DATA.get('latest.json'),snapshotBefore);

const tag=(await wikiCall('GET',keys.read)).headers.get('etag');
const conditional=token=>route(new Request('https://example.test/api/wiki?part=7-b-143',{
  headers:{Authorization:'Bearer '+token,'If-None-Match':tag}}),()=>db,keys,obj);
assert.equal((await conditional(keys.read)).status,304);
assert.equal((await conditional(keys.write)).status,401);
assert.equal(wikiObject('/api/wiki?part=head'),'wiki-head.json');

const known=tag.slice(1,-1);
const marker=(token)=>route(new Request('https://example.test/api/wiki?part=7-b-143&known='+known,{
  headers:{Authorization:'Bearer '+token}}),()=>db,keys,obj);
assert.equal((await marker(keys.read)).status,204);
assert.equal((await marker(keys.write)).status,401);
