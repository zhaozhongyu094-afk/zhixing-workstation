import {createHash,verify} from 'node:crypto';
import {accepted,deviceRow,parsed,send,spki} from './devices.js';

const reads={type:'json',consistency:'strong'};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const deviceId=/^[0-9a-f]{64}$/;
const day=/^\d{4}-\d{2}-\d{2}$/;
const b64=/^[A-Za-z0-9_-]+$/;
const save=(db,k,v)=>db.set(k,JSON.stringify(v));
async function keys(db,prefix){
  const found=[];let cursor;
  do{
    const page=await db.list({prefix,cursor,consistency:'strong'});
    found.push(...page.blobs.map(b=>b.key));cursor=page.nextCursor;
  }while(cursor);
  return found;
}
function envelope(obj){
  return obj&&Object.keys(obj).sort().join(',')==='ct,n'&&typeof obj.ct==='string'&&obj.ct.length>=22&&b64.test(obj.ct)&&typeof obj.n==='string'&&/^[\w-]{16}$/.test(obj.n);
}
export async function handleDiary(req,registry,box,token){
  if(!token||!/^[\w-]{43}$/.test(token))return send(503);
  try{
    const url=new URL(req.url,'https://staging.invalid'),q=url.searchParams,kind=q.get('kind');
    const owner=accepted(req,token),device=owner?q.get('device'):req.headers.get('X-ZX-Device');
    if(owner&&kind==='work'&&req.method==='GET'){
      const interested=await keys(box,'readers/');
      const devices=[];
      for(const reader of interested){
        const id=reader.slice('readers/'.length),record=await deviceRow(registry,id);
        if(record?.state!=='active')continue;
        devices.push({id,publicKey:record.publicKey,provisioned:!!await box.get('keys/'+id,reads),
          pending:(await keys(box,'ops/'+id+'/')).slice(0,64).map(k=>k.split('/').pop()),
          days:(await keys(box,'wants/'+id+'/')).slice(0,32).map(k=>k.split('/').pop())});
      }
      return send(200,{devices});
    }
    if(!deviceId.test(device||''))return send(401);
    const row=await deviceRow(registry,device);if(!row||row.state!=='active')return send(403);
    let body=null,proof=null;
    if(req.method==='PUT'){
      try{body=await parsed(req,owner?1024*1024:100*1024);}catch{return send(400);}
    }else if(req.method!=='GET')return send(405);
    if(!owner){
      const stamp=req.headers.get('X-ZX-Time')||'',signature=req.headers.get('X-ZX-Signature')||'';
      if(!/^\d{10}$/.test(stamp)||Math.abs(Date.now()/1000-Number(stamp))>300||!/^[-\w]{342}$/.test(signature))return send(401);
      if(body&&!envelope(body))return send(400);
      const digest=createHash('sha256').update(body?body.n+'.'+body.ct:'').digest('hex');
      const message=['ZX-DIARY-1',req.method,url.pathname+url.search,device,stamp,digest].join('\n');
      if(!verify('sha256',Buffer.from(message),spki(row.publicKey),Buffer.from(signature,'base64url')))return send(401);
      proof={stamp,signature};
    }
    let key;
    const workspace=q.get('scope')==='workspace';
    if(workspace && kind==='state')key='state/'+device;
    else if(workspace && kind==='page' && /^[a-f0-9]{64}$/.test(q.get('id')||''))key='pages/'+device+'/'+q.get('id');
    else if(kind==='key')key='keys/'+device;
    else if(!workspace && kind==='day'&&day.test(q.get('day')||'') && Number.isFinite(Date.parse(q.get('day')+'T00:00:00Z')) &&
      new Date(q.get('day')+'T00:00:00Z').toISOString().slice(0,10)===q.get('day') &&
      q.get('day')<=new Date(Date.now()+28800000).toISOString().slice(0,10))key='days/'+device+'/'+q.get('day');
    else if((kind==='op'||kind==='receipt')&&uuid.test(q.get('id')||''))key=(kind==='op'?'ops/':'acks/')+device+'/'+q.get('id');
    else return send(400);
    if(req.method==='GET'){
      if(kind==='op'&&!owner)return send(403);
      const value=await box.get(key,reads);
      if(!owner && kind==='key' && !value && !(await box.get('readers/'+device,reads))){
        await save(box,'readers/'+device,1);
      }
      if(!owner && kind==='day'){
        const today=new Date(Date.now()+28800000).toISOString().slice(0,10);
        if(!value || (q.get('day')!==today && Date.now()-(value.updated||0)>60000)){
          const want='wants/'+device+'/'+q.get('day');
          if(!(await box.get(want,reads)))await save(box,want,1);
        }
      }
      if(!value)return send(404);
      return send(200,kind==='receipt' || kind==='day' ? (value.sealed??value) : value);
    }
    if(!owner){
      if(kind!=='op')return send(403);
      const hash=createHash("sha256").update(body.n+"."+body.ct).digest("hex");
      const ack=await box.get('acks/'+device+'/'+q.get('id'),reads);
      if(ack)return ack.hash===hash?send(202,{status:'queued'}):send(409);
      const old=await box.get(key,reads);
      if(old && (old.body.ct!==body.ct||old.body.n!==body.n))return send(409);
      if(!old)await save(box,key,{body,proof});
      return send(202,{status:'queued'});
    }
    if(kind==='op')return send(403);
    if(kind==='key'?!/^[-\w]{342}$/.test(body?.wrappedKey||''):!envelope(body))return send(400);
    if(kind==='receipt'){
      const opKey='ops/'+device+'/'+q.get('id'),pending=await box.get(opKey,reads);
      if(!pending)return await box.get(key,reads)?send(204):send(404);
      const hash=createHash("sha256").update(pending.body.n+"."+pending.body.ct).digest("hex");
      await save(box,key,{hash,sealed:body});await box.delete(opKey);
    }else await save(box,key,kind==='day'?{sealed:body,updated:Date.now()}:kind==='key'?{wrappedKey:body.wrappedKey}:body);
    if(kind==='day')await box.delete('wants/'+device+'/'+q.get('day'));
    return send(204);
  }catch{return send(503);}
}
