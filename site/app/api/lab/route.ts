import {env} from 'cloudflare:workers'
import {run,LabError} from '../../../server/lab'
import {createLLMClient} from '../../../server/llm'
export const dynamic='force-dynamic'
export async function POST(req:Request){
 const send=(object:unknown,status=200)=>Response.json(object,{status,headers:{'Cache-Control':'no-store'}})
 if(!req.headers.get('content-type')?.includes('application/json')||req.headers.get('x-realty-demo')!=='1'||req.headers.get('sec-fetch-site')==='cross-site')return send({error:'請透過示範平台操作'},403)
 try{
  const text=await req.text()
  if(text.length>2200)return send({error:'請縮短輸入內容'},413)
  const input=JSON.parse(text)
  if(!input||Array.isArray(input)||typeof input!=='object')return send({error:'格式不符'},400)
  const st=req.headers.get('x-staff-session')||''
  let llm
  if(env.S1_LLM_URL){
   try{llm=createLLMClient({url:env.S1_LLM_URL,token:env.S1_LLM_TOKEN,timeoutMs:env.S1_LLM_TIMEOUT_MS?Number(env.S1_LLM_TIMEOUT_MS):10000})}catch(e){console.error('invalid S1_LLM_URL',e instanceof Error?e.message.slice(0,100):'unknown')}
  }
  return send(await run(env.DB!,input,st,undefined,llm))
 }catch(e){
  if(e instanceof LabError)return send({error:e.message},409)
  if(e instanceof SyntaxError)return send({error:'訊息格式錯誤'},400)
  console.error('lab failure',e instanceof Error?e.message.slice(0,145):'unknown')
  return send({error:'暫時無法連接資料庫。請重新整理後再試。'},500)
 }
}
