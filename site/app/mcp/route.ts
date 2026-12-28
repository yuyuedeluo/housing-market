import {env} from 'cloudflare:workers'
import {rpc} from '../../server/mcp'
export const dynamic='force-dynamic'
export async function POST(req:Request){
 try{
  const raw=await req.text()
  if(raw.length>4000)return new Response(null,{status:413})
  const out=await rpc('observer',JSON.parse(raw),{profile:null},async id=>env.DB!.prepare("SELECT t.task_id,t.state,q.status AS quota FROM tasks t JOIN quota_ledger q ON t.task_id=q.task_id WHERE t.task_id=?").bind(id).first())
  return out?Response.json(out,{headers:{'Cache-Control':'no-store'}}):new Response(null,{status:202})
 }catch{return Response.json({jsonrpc:'2.0',id:null,error:{code:-32700,message:'Parse error'}})}
}
