import { getStore } from '@edgeone/pages-blob';
import { route } from '../relay.js';

export default async function onRequest({request,env}) {
  const config=env??{};
  const keys={read:config.ZHIXING_READ_TOKEN ?? globalThis.process?.env?.ZHIXING_READ_TOKEN,
              write:config.ZHIXING_WRITE_TOKEN ?? globalThis.process?.env?.ZHIXING_WRITE_TOKEN};
  const store=()=>getStore('zhixing-relay-v1');
  let name='latest.json';
  if(request.method==='GET' && request.headers.get('Authorization')==='Bearer '+keys.read &&
     await store().get('legacy-upgrade-only',{type:'text',consistency:'strong'}))name='upgrade-v2.json';
  return route(request,store,keys,name);
}
