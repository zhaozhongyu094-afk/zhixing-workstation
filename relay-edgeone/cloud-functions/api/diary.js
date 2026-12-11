import {getStore} from '@edgeone/pages-blob';
import {handleDiary} from '../diary.js';

export default async function onRequest({request,env}){
  const admin=env?.ZHIXING_WRITE_TOKEN ?? globalThis.process?.env?.ZHIXING_WRITE_TOKEN;
  return handleDiary(request,getStore('zhixing-relay-v1'),getStore(new URL(request.url,'https://sync.nolansage.online').searchParams.get('scope')==='workspace'?'zhixing-workspace-v1':'zhixing-diary-v1'),admin);
}
