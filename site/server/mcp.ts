// One JSON-RPC dispatcher, two transports. Agent identity is bound by the server,
// never taken from tools/call arguments. External requests use the observer ACL.
export type Actor='S1'|'S2'|'S3'|'S4'|'S5'|'observer'
type Ctx={profile:any,task?:any,counts?:any}
const info:Record<Actor,string[]>={S1:['get_preferences'],S2:['check_sensitive_data','verify_citations'],S3:['get_entitlements'],S4:['get_usage_stats','propose_plan'],S5:['get_audit_events'],observer:['demo_capabilities','task_status']}
const labels:Record<string,string>={get_preferences:'讀取顯示偏好',check_sensitive_data:'檢查敏感內容',verify_citations:'比對論點與來源',get_entitlements:'核對方案權益',get_usage_stats:'彙整會員用量',propose_plan:'提出方案申請',get_audit_events:'讀取事件統計',demo_capabilities:'列出展示支援的流程',task_status:'依任務編號讀取狀態與額度處理結果'}
const fields:Record<string,any>={task_status:{task_id:{type:'string',maxLength:40}},propose_plan:{target:{type:'string',enum:['research']}},check_sensitive_data:{sensitive:{type:'boolean'}},verify_citations:{claims:{type:'array'},sources:{type:'array'}}}
export const allowed=(actor:Actor)=>info[actor]
export const rules=Object.fromEntries(Object.entries(info).filter(([k])=>k!=='observer').map(([k,v])=>[k,v.map(n=>({name:n,label:labels[n]}))]))
const error=(id:any,code:number,message:string)=>({jsonrpc:'2.0',id,error:{code,message}})
export async function rpc(actor:Actor,request:any,ctx:Ctx,lookup?:(key:string)=>Promise<any>):Promise<any>{
 const id=request?.id??null
 if(request?.jsonrpc!=='2.0'||typeof request?.method!=='string')return error(id,-32600,'Invalid Request')
 const wrap=(result:any)=>({jsonrpc:'2.0',id,result})
 if(request.method==='server/discover')return wrap({supportedVersions:['2026-07-28'],capabilities:{tools:{}}})
 if(request.method==='initialize')return wrap({protocolVersion:'2025-06-18',capabilities:{tools:{}},serverInfo:{name:'realty-g13',version:'1.0.0'}})
 if(request.method==='notifications/initialized')return null
 if(request.method==='ping')return wrap({})
 if(request.method==='tools/list')return wrap({tools:allowed(actor).map(name=>({name,description:labels[name],inputSchema:{type:'object',properties:fields[name]||{},required:Object.keys(fields[name]||{}),additionalProperties:false},annotations:{readOnlyHint:true}}))})
 if(request.method!=='tools/call')return error(id,-32601,'Method not found')
 const name=request.params?.name, args=request.params?.arguments??{}
 if(!allowed(actor).includes(name))return wrap({isError:true,content:[{type:'text',text:'ACL_DENIED · 此身分沒有這項工具的權限，未存取或變更任何資料。'}]})
 const props=fields[name]||{}
 if(!args||typeof args!=='object'||Array.isArray(args)||Object.keys(args).some(k=>!Object.hasOwn(props,k))||Object.keys(props).some(k=>!(k in args)))return error(id,-32602,'Invalid parameters')
 let data:any
 switch(name){
 case 'demo_capabilities':data={mode:'simulation',examples:['Q2','Q5','Q7'],methods:['task_status'],access:'read-only'};break
 case 'task_status':
  if(typeof args.task_id!=='string'||!/^T-[A-F0-9]{10}$/.test(args.task_id))return error(id,-32602,'請提供正確的 task_id')
  data=await lookup?.(args.task_id)??{found:false};break
 case 'get_preferences':data={preference:ctx.profile.preference};break
 case 'get_entitlements':data={plan:ctx.profile.plan,can_export:!!ctx.profile.exportable,available:ctx.profile.available};break
 case 'get_usage_stats':data={quota:ctx.profile.quota,used:ctx.profile.used,reserved:ctx.profile.held};break
 case 'get_audit_events':data=ctx.counts??{task_id:ctx.task?.task_id,state:ctx.task?.state};break
 case 'propose_plan':if(args.target!=='research')return error(id,-32602,'Invalid target')
  data={target:args.target,requires_human:true};break
 case 'check_sensitive_data':data={flagged:args.sensitive===true};break
 case 'verify_citations':data={matched:args.claims.length>0&&args.claims.every((c:any)=>args.sources.includes(c))};break
 }
 return wrap({content:[{type:'text',text:JSON.stringify(data)}],structuredContent:data,isError:false})
}
export async function transport(actor:Actor,name:string,args:any,context:Ctx){
 const request={jsonrpc:'2.0',id:crypto.randomUUID().slice(0,8),method:'tools/call',params:{name,arguments:args}}
 const start=performance.now()
 const response=await rpc(actor,JSON.parse(JSON.stringify(request)),context)
 return {request,response,elapsed_ms:Math.round((performance.now()-start)*100)/100}
}
