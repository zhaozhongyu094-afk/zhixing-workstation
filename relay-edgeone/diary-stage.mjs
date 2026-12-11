// Isolated HTTPS host for the real handlers. No production store or network calls.
import https from "node:https";
import fs from "node:fs";
import path from "node:path";
import {handleDevice} from "./cloud-functions/devices.js";
import {handleDiary} from "./cloud-functions/diary.js";
const dir=process.argv[2],cfg=JSON.parse(fs.readFileSync(path.join(dir,"stage.json"),"utf8"));
function store(label){
  const folder=path.join(dir,label);fs.mkdirSync(folder,{recursive:true});
  const file=k=>path.join(folder,Buffer.from(k).toString("base64url")+".json");
  return {
    async get(k){try{return JSON.parse(fs.readFileSync(file(k),"utf8"));}catch(e){if(e.code==="ENOENT")return null;throw e;}},
    async set(k,v){const f=file(k);fs.writeFileSync(f+".tmp",v);fs.renameSync(f+".tmp",f);},
    async delete(k){fs.rmSync(file(k),{force:true});},
    async list({prefix}){return {blobs:fs.readdirSync(folder).filter(n=>n.endsWith(".json")).map(n=>({key:Buffer.from(n.slice(0,-5),"base64url").toString()})).filter(v=>v.key.startsWith(prefix))};}
  };
}
const registry=store("accounts"),box=store("diary-ciphertext"),workspace=store("workspace-ciphertext");
const server=https.createServer({cert:fs.readFileSync(path.join(dir,"server-cert.pem")),key:fs.readFileSync(path.join(dir,"server-key.pem"))},async(incoming,out)=>{
  try{
    const url=new URL(incoming.url,cfg.origin),headers=new Headers(incoming.headers);
    const req={method:incoming.method,url:url.href,headers,body:incoming};
    let res;
    if(url.pathname==="/api/device")res=await handleDevice(req,()=>registry,cfg.writeToken);
    else if(url.pathname==="/api/diary")res=await handleDiary(req,registry,url.searchParams.get("scope")==="workspace"?workspace:box,cfg.writeToken);
    else res=new Response(null,{status:404});
    out.writeHead(res.status,Object.fromEntries(res.headers));out.end(Buffer.from(await res.arrayBuffer()));
  }catch{out.writeHead(503);out.end();}
});
server.on("error",()=>process.exit(1));
server.listen(Number(new URL(cfg.origin).port),"127.0.0.1");
