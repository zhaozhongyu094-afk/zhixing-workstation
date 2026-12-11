import { createHmac } from 'node:crypto';
import { getStore } from '@edgeone/pages-blob';
import { route, wikiObject } from '../relay.js';

export default async function onRequest({request, env}) {
  const name = wikiObject(request.url);
  if (!name) return new Response(null, {status: 400, headers: {'Cache-Control':'private, no-store'}});
  const config = env ?? {};
  const masterWrite = config.ZHIXING_WRITE_TOKEN ?? globalThis.process?.env?.ZHIXING_WRITE_TOKEN;
  if (!/^[A-Za-z0-9_-]{43}$/.test(masterWrite ?? '')) return new Response(null, {status:503});
  const wikiWrite = createHmac('sha256', masterWrite).update('zhixing-wiki-publish-v1').digest('base64url');
  const read=config.ZHIXING_READ_TOKEN ?? globalThis.process?.env?.ZHIXING_READ_TOKEN;
  const store=()=>getStore('zhixing-relay-v1');
  // Old phones can still obtain the signed upgrade from /api/zhixing.
  if(request.method==='GET' && request.headers.get('Authorization')==='Bearer '+read &&
     await store().get('legacy-upgrade-only',{type:'text',consistency:'strong'}))
    return new Response(null,{status:401,headers:{'Cache-Control':'private, no-store'}});
  return route(request,store,{read,write:wikiWrite},name,name==='wiki-head.json');
}
