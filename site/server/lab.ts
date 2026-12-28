import { mock11,parse,parseQueries,regions,PERIOD,METRIC,type Partner,type Packet,type QuerySpec } from './partner'
import { type Actor, rules,transport } from './mcp'
import { type S1Advisor, type S1Decision } from './llm'
type Input=Record<string,any>
export type Connection={prepare:(sql:string)=>any,batch:(statements:any[])=>Promise<any[]>}
export const WAIT='TASK_STATE_INPUT_REQUIRED', TIME='TIMED_OUT', DONE='TASK_STATE_COMPLETED', CANCELED='TASK_STATE_CANCELED', NO='TASK_STATE_REJECTED'
const code=(prefix:string)=>prefix+'-'+crypto.randomUUID().replace(/-/g,'').slice(0,10).toUpperCase()
export class LabError extends Error{}
function requireTrue(x:any,m:string):asserts x{if(!x)throw new LabError(m)}
const profileSQL=`SELECT m.*,p.title,p.quota,p.exportable,
 (SELECT count(*) FROM quota_ledger q WHERE q.member_id=m.id AND q.status='charged') AS used,
 (SELECT count(*) FROM quota_ledger q WHERE q.member_id=m.id AND q.status='held') AS held
 FROM members m JOIN plans p ON p.code=m.plan`
const byId=`SELECT t.*,q.status AS balance FROM tasks t LEFT JOIN quota_ledger q ON t.task_id=q.task_id`
const plans=[['free','免費會員',10,0],['plus','收費會員',30,1],['research','研究會員',50,1]]
const defaults=[['M-013','林予安','free'],['M-021','許子晴','plus'],['M-034','周子維','research']]
export async function run(db:Connection,input:Input,staffToken='',partner:Partner=mock11,llm?:S1Advisor):Promise<any>{
 const now=Date.now()
 const sql=(s:string,...args:any[])=>args.length?db.prepare(s).bind(...args):db.prepare(s)
 const one=async(s:string,...args:any[])=>sql(s,...args).first()
 const rows=async(s:string,...args:any[])=> (await sql(s,...args).all()).results as any[]
 const guard=(s:string,...a:any[])=>sql('INSERT OR REPLACE INTO write_guard(key,ok) VALUES (1, CASE WHEN ('+s+') THEN 1 ELSE 0 END)',...a)
 const commit=async(statements:any[])=>{
  try{await db.batch(statements)}catch(e){if(/precondition|constraint failed|UNIQUE constraint/i.test(String(e)))throw new LabError('資料已更新，請重新整理確認最新狀態。');throw e}
 }
 const action=String(input.action||'view')
 if(!(await one("SELECT id FROM members WHERE id='M-013'"))){
  await commit([...plans.map(p=>sql('INSERT OR IGNORE INTO plans(code,title,quota,exportable) VALUES (?,?,?,?)',...p)),...defaults.map(m=>sql('INSERT OR IGNORE INTO members(id,alias,plan,preference,status,created) VALUES (?,?,?,? ,?,?)',...m,'趨勢圖','active',now))])
 }
 const mid=String(input.member||'M-013')
 const get=async()=>{const m=await one(profileSQL+' WHERE m.id=?',mid);requireTrue(m,'查無此展示會員');m.available=m.quota-m.used-m.held;return m}
 const expired=await rows("SELECT task_id,member_id FROM tasks WHERE state IN (?,?) AND changed<? LIMIT 25",WAIT,TIME,now-1800000)
 for(const old of expired){
  try{await commit([guard("EXISTS(SELECT 1 FROM tasks WHERE task_id=? AND state IN (?,?) AND changed<?)",old.task_id,WAIT,TIME,now-1800000),
  sql("UPDATE tasks SET state='EXPIRED',revision=revision+1,changed=? WHERE task_id=?",now,old.task_id),
  sql("UPDATE quota_ledger SET status='released',at=? WHERE task_id=? AND status='held'",now,old.task_id),
  sql("INSERT INTO events(task_id,member_id,channel,actor,title,payload,at) VALUES(?,?,'ledger','後端','超過 30 分鐘，釋放預留額度','{}',?)",old.task_id,old.member_id,now)])}catch(e){if(!(e instanceof LabError))throw e}
 }
 let member=await get()
 let isStaff=!!(staffToken&&await one("SELECT token FROM staff_sessions WHERE token=? AND expires>?",staffToken,now))
 let key=String(input.task||'')
 const taskByKey=()=>one(byId+' WHERE t.member_id=? AND t.task_id=?',mid,key)
 let task=key?await taskByKey():null
 if(key&&!task)throw new LabError('任務不存在，或不屬於此會員。')
 let message='',newToken='',rpcLog:any=null,batchResults:any[]=[]
 const records:any[]=[]
 const log=(ch:string,actor:string,title:string,payload:any={},tid:string|null=key||null,memberId=mid)=>records.push(sql('INSERT INTO events(task_id,member_id,channel,actor,title,payload,at) VALUES (?,?,?,?,?,?,?)',tid,memberId,ch,actor,title,JSON.stringify(payload),now))
 const call=async(actor:Actor,name:string,args:any={},title?:string,counts?:any)=>{
   const result=await transport(actor,name,args,{profile:member,task,counts})
   const denied=result.response.result?.isError||result.response.error
   log('MCP',actor,denied?'拒絕越權呼叫':title||name,result)
   rpcLog=result
   return result.response.result?.structuredContent
 }
 if(action==='staffIn'){
   // Explicit role simulation in the private owner sandbox. Not a public login.
   newToken=crypto.randomUUID()
   await commit([sql('DELETE FROM staff_sessions WHERE expires<=?',now),sql('INSERT INTO staff_sessions(token,expires) VALUES(?,?)',newToken,now+1800000)])
   isStaff=true
 }else if(action==='staffOut'){
   await commit([sql('DELETE FROM staff_sessions WHERE token=?',staffToken)]);isStaff=false
 }else if(action==='preference'){
   requireTrue(['趨勢圖','數據表'].includes(input.value),'偏好格式無效')
   log('member','會員','更新顯示偏好',{value:input.value},null)
   await commit([sql('UPDATE members SET preference=? WHERE id=?',input.value,mid),...records])
   message='已更新顯示偏好'
 }else if(action==='apply'){
   requireTrue(member.plan!=='research','已是研究會員')
   key=''
   await call('S4','propose_plan',{target:'research'},'送出研究方案申請')
   const id=code('R')
   log('review','S4','等待員工人工核准',{request_id:id,requested:'research'})
   await commit([guard("NOT EXISTS(SELECT 1 FROM plan_requests WHERE member_id=? AND status='pending') AND EXISTS(SELECT 1 FROM members WHERE id=? AND plan!='research')",mid,mid),sql("INSERT INTO plan_requests(id,member_id,target,status,at) VALUES(?,?,'research','pending',?)",id,mid,now),...records])
   message='已送交員工審核，核准前維持原方案'
 }else if(action==='review'){
   requireTrue(isStaff,'請先進入示範員工身分')
   const r=await one("SELECT * FROM plan_requests WHERE id=? AND status='pending'",String(input.id))
   requireTrue(r,'申請已處理或不存在')
   const decision=input.decision
   requireTrue(['approved','declined'].includes(decision),'審核決策無效')
   const yes=decision==='approved'
   log('review','員工 E-001',yes?'核准研究會員':'退回研究申請',{request_id:r.id,decision,reason:yes?'資格確認完成':'研究用途須補件'},null,r.member_id)
   await commit([guard("EXISTS(SELECT 1 FROM plan_requests WHERE id=? AND status='pending')",r.id),sql('UPDATE plan_requests SET status=? WHERE id=?',decision,r.id),...(yes?[sql("UPDATE members SET plan='research' WHERE id=?",r.member_id)]:[]),...records])
   message=yes?'核准完成，後端已更新會員方案':'已退回申請，保留原方案'
 }else if(action==='tool'){
   const a=input.actor as Actor
   requireTrue(['S1','S2','S3','S4','S5'].includes(a),'未授權的角色')
   const name=String(input.name)
   requireTrue(['get_preferences','get_usage_stats','get_entitlements','get_audit_events','check_sensitive_data','verify_citations','write_knowledge','set_quota','propose_plan','read_database'].includes(name),'不支援的示範')
   const counts=(a==='S5')?await one('SELECT count(*) AS events, COALESCE(sum(CASE WHEN payload LIKE ? THEN 1 ELSE 0 END),0) AS blocked FROM events WHERE member_id=?','%ACL_DENIED%',mid):undefined
   await call(a,name,name==='check_sensitive_data'?{sensitive:true}:name==='verify_citations'?{claims:['IDX'],sources:['IDX']}:name==='propose_plan'?{target:'research'}:{},'工具測試 · '+name,counts)
   await commit(records)
   message=rpcLog.response.result?.isError?'權限不足，後端已拒絕並記錄':'工具執行完成'
 }else if(['start','resume','retry','cancel','verify','fail'].includes(action)){
   const start=action==='start'
   if(start){
    requireTrue(typeof input.nonce==='string'&&/^[a-zA-Z0-9-]{8,64}$/.test(input.nonce),'缺少請求識別碼')
    const duplicate=await one('SELECT task_id FROM tasks WHERE nonce=? AND member_id=?',input.nonce,mid)
    if(duplicate)return run(db,{action:'view',member:mid,task:duplicate.task_id},staffToken,partner)
   }else requireTrue(task,'請指定要接續的任務')
   if(!start&&(![WAIT,TIME].includes(task.state)||action==='verify')){
     log('status','S3','查回原任務，未重新派工',{task_id:key,trace_id:task.trace_id,state:task.state,charged:task.balance==='charged'?1:0})
     await commit(records);message='已查回原任務，沒有再次扣額'
   }else{
    const raw=String(input.question||'').trim()
    if(start)requireTrue(raw.length>0&&raw.length<=220,'請輸入 1 至 220 字的問題')
    const baseSpecs:QuerySpec[]=start?parseQueries(raw):[{area:task.area,intent:task.kind,sensitive:false}]
    let specs:QuerySpec[]=baseSpecs
    let s1Meta:S1Decision|null=null
    if(start&&llm&&!baseSpecs.some(s=>s.sensitive)){
     s1Meta=await llm.analyze(raw,baseSpecs)
     specs=s1Meta.queries?.length?s1Meta.queries:baseSpecs
    }
    const isMulti=start&&specs.length>1&&!specs.some(s=>s.sensitive)
    if(isMulti){
     const compliantNeed=Math.max(1,specs.filter(s=>s.intent==='trend'||s.intent==='policy').length)
     requireTrue(member.available>=compliantNeed,'可用額度不足：本次包含 '+compliantNeed+' 筆合規查詢，目前僅剩 '+member.available+' 次可用額度，請減少問題數或先取消暫停中的任務。')
    }
    const executeSpecs=isMulti?specs:[specs[0]]
    for(let idx=0;idx<executeSpecs.length;idx++){
     const spec=executeSpecs[idx]
     const intent=start?spec.intent:task.kind
     let area=start?spec.area:task.area
     if(action==='resume'){
       requireTrue(task.state===WAIT&&regions.includes(input.area),'請選擇一個有效的地區');area=input.area
     }
     if(action==='retry')requireTrue(task.state===TIME,'目前沒有逾時任務')
     if(!start&&action!=='cancel'&&action!=='fail')requireTrue(task.balance==='held','原保留額度已失效')
     const subNonce=start?(idx===0?input.nonce:String(input.nonce).slice(0,58)+'-q'+(idx+1)):''
     if(start)key=code('T')
     const trace=start?code('TR'):task.trace_id
     const canonical=spec.sensitive?'涉及敏感資料的查詢（已隱藏）':intent==='forecast'?(area||'')+'明年房價會漲嗎？':intent==='complex'?'多段相依的比較問題':intent==='unsupported'?'超出示範範圍的問題':intent==='period'?'指定其他期間的房價指數':(area||'')+'近五年的房價指數怎麼變？'+(intent==='policy'?'期間有哪些政策？':'')
     const question=start?canonical:task.question
     const plan=start?member.plan:task.plan
     const packet:Packet={task_id:key,trace_id:trace,action:start?'send':action==='resume'?'continue':action==='cancel'?'cancel':'retry',input:{area,intent,metric:METRIC,data_period:PERIOD},output:plan==='free'?'summary':'report'}
     let state='',report:any=null
     if(start){
       await call('S1','get_preferences',{},'讀取會員偏好')
       if(isMulti)log('status','S1','一句多題拆解（第 '+(idx+1)+' / '+executeSpecs.length+' 筆）',{batch_index:idx+1,batch_total:executeSpecs.length,area,intent})
       if(s1Meta){
         log('LLM','S1',s1Meta.mode==='llm'?'S1 雲端 LLM 語意解析':s1Meta.mode==='local_nb'?'S1 本地小模型分類':'S1 雲端不可用，退回規則模式',{mode:s1Meta.mode,model:s1Meta.model,elapsed_ms:s1Meta.elapsed_ms,structured:s1Meta.structured??null,resolved:{area:spec.area,intent:spec.intent,sensitive:spec.sensitive},...(isMulti?{batch_index:idx+1,batch_total:executeSpecs.length}:{}),...(s1Meta.fallback_reason?{fallback_reason:s1Meta.fallback_reason}:{})})
       }
       const scan=await call('S2','check_sensitive_data',{sensitive:spec.sensitive},'檢查敏感資料')
       if(scan.flagged){state='BLOCKED';report={message:'S2 標記敏感內容，後端已攔截。請改查區域統計。'}}
       else{
        const rights=await call('S3','get_entitlements',{},'讀取可用額度與權益')
        requireTrue(rights.available>0,'可用額度不足，請先取消暫停中的任務或切換展示會員。')
        log('ledger','後端','預留 1 次額度',{task_id:key,reserved:1})
       }
     }
     // Reserve durably before calling the partner. If the process stops, recovery
     // always checks the original task, and nonce replay cannot dispatch again.
     const reserve=async(initial:string,details:any)=>{
       const blocked=initial==='BLOCKED'
       await commit([
        ...(blocked?[]:[guard("EXISTS(SELECT 1 FROM members m JOIN plans p ON p.code=m.plan WHERE m.id=? AND m.plan=? AND m.status='active' AND p.quota>(SELECT count(*) FROM quota_ledger WHERE member_id=m.id AND status IN ('held','charged')))",mid,member.plan)]),
        sql('INSERT INTO tasks(task_id,trace_id,member_id,nonce,question,state,area,kind,plan,report,created,changed,revision) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,1)',key,trace,mid,subNonce,question,initial,area,intent,plan,JSON.stringify(details),now,now),
        sql('INSERT INTO quota_ledger(task_id,member_id,status,at) VALUES(?,?,?,?)',key,mid,blocked?'released':'held',now),...records
       ])
       records.length=0
     }
     if(start&&!state){
      try{await reserve(TIME,{message:'先前查詢尚未取得回應，請先查原任務。'})}catch(e){
       if(e instanceof LabError){
        const repeat=await one('SELECT task_id FROM tasks WHERE nonce=? AND member_id=?',subNonce,mid)
        if(repeat)return run(db,{action:'view',member:mid,task:repeat.task_id},staffToken,partner)
       }
       throw e
      }
     }
     if(!state){
      try{
       if(action==='retry'){
         const check={...packet,action:'get' as const}
         const last=await partner.dispatch(check)
         log('A2A','S3','先查原任務狀態',{request:check,response:last})
         requireTrue(last.task_id===key&&last.trace_id===trace,'任務編號不符，重試已停止')
         if(last.state==='TASK_STATE_WORKING') {
           log('status','S3','原任務仍執行中，僅查詢狀態，不重送',{task_id:key,state:last.state})
           await commit(records)
           const pending=await run(db,{action:'view',member:mid,task:key},staffToken,partner)
           return {...pending,message:'原任務仍在執行中，請稍後重查。'}
         }
         if(last.state!=='RETRY_ALLOWED') report=last
       }
       if(action==='fail'){
         state='TASK_STATE_FAILED';report={message:'模擬第 11 組服務失敗，已釋放額度。'}
         log('A2A','S3','模擬服務失敗',{task_id:key,trace_id:trace,state})
       }else if(start&&input.timeout){
         state=TIME
         report={message:'模擬等待逾時。可查詢原任務再重試，或取消並釋放額度。'}
         log('A2A','S3','模擬回應逾時，保留原任務',{request:packet,response:{state:TIME,simulated:true}})
       }else{
         if(!report){
          log('A2A','S3',action==='cancel'?'取消原任務':action==='resume'?'沿用原編號補充地區':action==='retry'?'沿用原編號重試':'送出白名單欄位',{request:packet})
          report=await partner.dispatch(packet)
         }
         requireTrue(report.task_id===key&&report.trace_id===trace,'回應識別碼不符，已停止處理')
         state=report.state
         requireTrue([WAIT,DONE,NO,CANCELED].includes(state),'不支援的任務狀態')
         if(state!==DONE)log('A2A','第 11 組',state===WAIT?'退回追問地區':state===NO?'超出範圍，未派送下游':'確認取消',{response:report})
         if(state===WAIT){
          if(s1Meta?.followup_question)report={...report,followup_question:s1Meta.followup_question}
          log('status','S1','儲存進度，等待會員補件',{state,missing:['area']})
         }
         if(state===DONE){
          if(report.rechecks)log('status','第 11 組','Agent 5 退回缺漏來源，重查一次',{rechecks:1})
          const verified=await call('S2','verify_citations',{claims:report.claims.map((c:any)=>c.source_id),sources:report.citations.filter((s:any)=>s.record_ref).map((s:any)=>s.source_id)},'逐句核對回傳來源')
          if(verified?.matched)log('A2A','第 11 組','回傳報告及來源',{response:report})
          if(!verified?.matched){state='TASK_STATE_FAILED';report={message:'引用不齊全，後端攔截並退回額度。'}}
         }
       }
      }catch(e){
        state=TIME
        report={message:'未能確認第 11 組回應。已保留原任務，請查詢狀態後重試或取消。'}
        log('status','S3','未確認回應，保留進度',{task_id:key,trace_id:trace,reason:e instanceof LabError?e.message:'PARTNER_UNAVAILABLE'})
      }
     }
     const balance=state===DONE?'charged':[WAIT,TIME].includes(state)?'held':'released'
     log('ledger','後端',balance==='charged'?'結算 1 次，放行報告':balance==='held'?'保留額度，尚未扣額':state==='BLOCKED'?'未派工，未預留額度':'釋放預留額度',{status:balance,charged:balance==='charged'?1:0})
     await call('S5','get_audit_events',{},'追蹤任務與額度',{task_id:key,state,balance,staged_events:records.length})
     if(state!=='BLOCKED') {
       const revision=start?1:task.revision
       await commit([
        guard("EXISTS(SELECT 1 FROM tasks t JOIN quota_ledger q ON q.task_id=t.task_id WHERE t.task_id=? AND t.member_id=? AND t.revision=? AND t.state IN (?,?) AND q.status='held')",key,mid,revision,WAIT,TIME),
        sql('UPDATE tasks SET area=?,state=?,report=?,changed=?,revision=revision+1 WHERE task_id=?',area,state,JSON.stringify(report),Date.now(),key),
        sql('UPDATE quota_ledger SET status=?,at=? WHERE task_id=? AND status=?',balance,Date.now(),key,'held'),...records
       ])
     }else await reserve('BLOCKED',report)
     records.length=0
     if(isMulti){
       batchResults.push({task_id:key,trace_id:trace,area,kind:intent,state,balance,question})
       member=await get()
     }
    }
    if(isMulti&&batchResults.length>1){
     const primaryTask=batchResults.find(b=>b.state===DONE)||batchResults.find(b=>b.state===WAIT||b.state===TIME)||batchResults[0]
     key=primaryTask.task_id
     const doneItems=batchResults.filter(b=>b.state===DONE)
     const rejItems=batchResults.filter(b=>b.state===NO)
     const waitItems=batchResults.filter(b=>b.state===WAIT||b.state===TIME)
     const parts:string[]=[]
     if(doneItems.length)parts.push(doneItems.length+' 筆完成（'+doneItems.map(x=>x.area||'未指定').join('、')+'）')
     if(waitItems.length)parts.push(waitItems.length+' 筆待處理')
     if(rejItems.length)parts.push(rejItems.length+' 筆超出範圍未扣額')
     message='已拆解為 '+batchResults.length+' 筆子查詢：'+parts.join('，')+'；可從右側「最近任務」或「任務追蹤」切換查看全部報告'
    }
   }
 }else if(action!=='view')throw new LabError('未知操作')
 member=await get()
 const [people,tasks,events,applications]=await Promise.all([
   rows(profileSQL+' ORDER BY m.id'),
   rows(byId+' WHERE t.member_id=? ORDER BY CASE WHEN q.status=\'held\' THEN 0 ELSE 1 END,t.changed DESC LIMIT 60',mid),
   rows('SELECT * FROM events WHERE member_id=? ORDER BY seq DESC LIMIT 100',mid),
   rows('SELECT r.*,m.alias FROM plan_requests r JOIN members m ON r.member_id=m.id '+(isStaff?'':' WHERE r.member_id=?')+' ORDER BY r.at DESC LIMIT 50',...(isStaff?[]:[mid]))
 ])
 const active=key?await taskByKey():null
 const history=active?await rows('SELECT * FROM events WHERE task_id=? AND member_id=? ORDER BY seq LIMIT 200',key,mid):[]
 const unpack=(r:any)=>({...r,payload:JSON.parse(r.payload)})
 return {member,people:isStaff?people:people.map(({id,alias,title})=>({id,alias,title})),tasks:tasks.map(({nonce,report,...t})=>t),active:active?{...active,nonce:undefined,report:JSON.parse(active.report)}:null,batch:batchResults,history:history.map(unpack),events:events.map(unpack),applications,isStaff,newToken,rules,regions,message,rpcLog}
}
