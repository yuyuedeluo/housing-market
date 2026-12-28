import {type Partner,type Packet} from './partner'
// This adapter is dormant by default. Replace encode/decode with Group 11's
// agreed wire mapping. URL and authorization come only from the backend.
export function serviceAdapter(url:string,auth:string,codec:{encode:(input:Packet)=>unknown,decode:(raw:unknown)=>any},send:typeof fetch=fetch):Partner{
 const endpoint=new URL(url)
 if(endpoint.protocol!=='https:'||endpoint.username||endpoint.password||endpoint.search||endpoint.hash||!auth)throw Error('Invalid service configuration')
 return {async dispatch(input){
  const response=await send(endpoint,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json','Authorization':'Bearer '+auth},signal:AbortSignal.timeout(8000),body:JSON.stringify(codec.encode(input))})
  if(!response.ok)throw Error('Remote status '+response.status)
  const result=codec.decode(await response.json())
  if(result.task_id!==input.task_id||result.trace_id!==input.trace_id)throw Error('Partner identity mismatch')
  return result
 }}
}
