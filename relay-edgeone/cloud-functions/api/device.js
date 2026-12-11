import { getStore } from '@edgeone/pages-blob';
import { handleDevice } from '../devices.js';

export default async function onRequest({request,env}) {
  const admin=env?.ZHIXING_WRITE_TOKEN ?? globalThis.process?.env?.ZHIXING_WRITE_TOKEN;
  return handleDevice(request,()=>getStore('zhixing-relay-v1'),admin);
}
