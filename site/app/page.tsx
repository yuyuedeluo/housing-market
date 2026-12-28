"use client"
import React,{useState,useEffect,useRef} from 'react'
import {MessagesSquare,Network,Activity,UsersRound,ShieldCheck,FileSearch,ChartNoAxesCombined,BookOpen,UserRound,RefreshCw,Check,Search,Plus,Send,FileText,Clock3,Inbox,Database,Copy,ChevronDown,ChevronRight,X,CheckCircle2,MessageSquareText,Landmark,Play,ShieldAlert,RotateCcw,ListChecks,ClipboardList,History,MapPin,SlidersHorizontal,LockKeyhole,Download,TriangleAlert,HelpCircle,CircleDashed,WalletCards,UserRoundCheck,Ellipsis,Braces,PanelTop,Layers,Filter,Table2} from 'lucide-react'
import {LineChart,Line,ResponsiveContainer,XAxis,YAxis,Tooltip,CartesianGrid} from 'recharts'
type Row=Record<string,any>
const nav=[['會員查詢',MessagesSquare],['任務追蹤',Activity],['Agent 與 MCP',Network],['員工工作台',UsersRound]] as const
const title=['房市查詢','任務追蹤','Agent 與 MCP','員工工作台']
const subtitle=['查詢六都房價指數，查看近五年的變化與相關政策。','選取任務，查看跨組訊息、補件過程與額度紀錄。','查看 Agent 允許呼叫的工具，實際測試後端如何處理。','查看方案、處理研究會員申請，並追蹤審核紀錄。']
const WAIT='TASK_STATE_INPUT_REQUIRED', TIME='TIMED_OUT',DONE='TASK_STATE_COMPLETED'
const stateNames:Row={TASK_STATE_INPUT_REQUIRED:'待補地區',TIMED_OUT:'回應逾時',TASK_STATE_COMPLETED:'查詢完成',TASK_STATE_CANCELED:'已取消',TASK_STATE_REJECTED:'超出範圍',BLOCKED:'已攔截',TASK_STATE_FAILED:'服務失敗',EXPIRED:'已逾期'}
const questions=['近五年的房價指數怎麼變？','台北市近五年房價指數如何變化？期間受哪些政策影響？','台北市明年房價會漲嗎？']
const samples=['補充地區','趨勢與政策','預測拒答']
const roleNames:Row={S1:'使用者窗口',S2:'內容審核',S3:'意圖分發',S4:'會員管理',S5:'系統管控'}
const labels:Row={held:'預留 1 次',charged:'已扣 1 次',released:'未扣額'}
const reviewNames:Row={pending:'待審核',approved:'已核准',declined:'已退回'}
const fmt=(x:number)=>new Date(x).toLocaleString('zh-TW',{timeZone:'Asia/Taipei',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false})
function State({value}:{value:string}){return <span className={'badge '+(value===DONE||value==='approved'?'good':value===WAIT||value===TIME||value==='pending'?'wait':value==='BLOCKED'||value==='TASK_STATE_FAILED'?'bad':'')}>{stateNames[value]||reviewNames[value]||value||'待送出'}</span>}
function Json({data}:{data:any}){return <pre>{JSON.stringify(data,null,2)}</pre>}
function Id({value}:{value:string}){const [done,set]=useState(false);return <button className="mono link" title="複製編號" onClick={async()=>{try{await navigator.clipboard.writeText(value);set(true);setTimeout(()=>set(false),1300)}catch{window.prompt('複製編號',value)}}}>{value}{done?<Check/>:<Copy/>}</button>}
function Mark(){return <svg viewBox="0 0 40 40" width="38" height="38" fill="none" aria-hidden="true"><rect width="40" height="40" rx="12" fill="#007C76"/><path d="M7 19 20 8l13 11" stroke="white" strokeWidth="3.1" strokeLinecap="round" strokeLinejoin="round"/><path d="M12 23v6m8-10v10m8-7v7" stroke="white" strokeWidth="3.3" strokeLinecap="round"/><path d="M27 10h5v5" stroke="#a6f1ba" strokeWidth="2.6" strokeLinecap="round"/></svg>}
function Skyline(){return <svg className="sky" viewBox="0 0 430 108" aria-hidden="true">
 <defs><linearGradient id="fade" x2="0%" y2="100%"><stop stopColor="#91cfc5" stopOpacity=".38"/><stop offset="1" stopColor="#91cfc5" stopOpacity=".04"/></linearGradient></defs>
 <circle cx="310" cy="49" r="32" fill="#ffe9c7"/>
 <path fill="url(#fade)" d="M0 100Q116 86 158 62T239 52Q258 53 283 60T347 53T430 85V108H0"/>
 <g stroke="#a2c9c4" strokeWidth="1.4" strokeLinejoin="round" fill="none"><path d="M2 100H63V90H86V77H98V91H106V71H130V95H141V53H155V64H168V91H178V78H191V88H203M390 102V87h15v15h24M292 94V64h14V52h11v38h11V71h18v26h10V81h12v16h7V73h11v29"/>
 <path d="M77 56h29M92 51h23M187 34h17M361 39h24M375 34h23M122 100h264M174 105h123"/>
 </g><g stroke="#599e9c" strokeWidth="1.45" strokeLinejoin="round" strokeLinecap="round" fill="#e1f2f0"><path d="M217 99V64h-8V49h-17v50zm-19-46v40m5-40v40M275 100V69l9-8 10 8v31M238 99V78l-4-6h31l-4 6v21zM239 72l-4-9h29l-4 9zM240 63l-4-9h27l-4 9zM240 54l-4-9h27l-4 9zM241 45l-4-9h25l-4 9zM242 36l-4-9h23l-4 9zM244 27V17h11v10M249.5 17V3"/><path d="M221 99V82h18v17m21 1V86h17v14M146 100H345M177 100V87h22v13M314 100V80h18v20M331 100V93h27v7M243 82v13m6-13v13m6-13v13" fill="none"/></g></svg>}
function EventList({list}:{list:Row[]}){return <div className="events">{list.length===0&&<p className="empty">這裡還沒有紀錄。</p>}{list.map(e=><details key={e.seq}><summary><span className={'tag '+e.channel}>{e.channel==='member'?'會員':e.channel==='ledger'?'額度':e.channel==='review'?'審核':e.channel==='status'?'狀態':e.channel}</span><span className="evtext"><b>{e.title}</b><small>{e.actor} · {fmt(e.at)} {e.task_id?' · '+e.task_id:''}</small></span><ChevronDown/></summary><Json data={e.payload}/></details>)}</div>}
function Report({task,preference,exportable}:{task:Row,preference:string,exportable:boolean}){
 const r=task.report
 const [show,setShow]=useState(preference==='數據表')
 const [idx,select]=useState<number|null>(null)
 const exportFile=()=>{const blob=new Blob(['\uFEFF地區,年度,模擬指數,資料編號\r\n'+r.data.map((d:Row)=>[r.area,d.year,d.value,r.citations[0].source_id].join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=task.task_id+'-模擬指數.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)}
 return <div className="result">
  <div className="spread"><h3>{r.area} · {r.metric}</h3><span className="tag">模擬資料</span></div>
  <div className="spread charthead"><div><b className="big">{r.data.at(-1).value.toFixed(1)}</b> 點 <strong className="rise">+{r.rate}%</strong><small>{r.data_period} 累計變化</small></div>
  <button className="quiet" onClick={()=>setShow(!show)}>{show?<ChartNoAxesCombined/>:<Table2/>}{show?'趨勢圖':'數據表'}</button></div>
  {show?<table className="year"><tbody><tr>{r.data.map((d:Row)=><th key={d.year}>{d.year}</th>)}</tr><tr>{r.data.map((d:Row)=><td key={d.year}>{d.value.toFixed(1)}</td>)}</tr></tbody></table>:
  <div className="plot"><ResponsiveContainer width="100%" height={154}><LineChart data={r.data} margin={{left:-12,right:18,bottom:2,top:12}}><CartesianGrid vertical={false} stroke="#e0eaea" strokeDasharray="4 4"/><XAxis tickLine={false} axisLine={false} dataKey="year" fontSize={13} stroke="#586d80"/><YAxis tickLine={false} axisLine={false} domain={['dataMin - 4','dataMax + 4']} width={55} tickCount={4} tickFormatter={n=>n.toFixed(0)} fontSize={13} stroke="#586d80"/><Tooltip formatter={(v:any)=>[v+' 點','模擬指數']}/><Line type="linear" strokeWidth={3} stroke="#00857c" dataKey="value" dot={{r:4,fill:'white',strokeWidth:2}} isAnimationActive={false}/></LineChart></ResponsiveContainer></div>}
  {r.claims.map((c:Row,i:number)=><div className="claim" key={i}>{c.text} <button className="link" onClick={()=>select(idx===i?null:i)}><FileSearch/>來源 {i+1}</button>{idx===i&&<div className="source"><b>{r.citations[i].title}</b><p>{r.citations[i].excerpt}</p><small>資料期間　{r.citations[i].data_period}</small><small>source_id　{c.source_id}</small><small>record_ref　{r.citations[i].record_ref}</small><small>subtask_id　{r.citations[i].subtask_id}</small></div>}</div>)}
  {r.rechecks===1&&<p className="note">第 11 組 Agent 5 發現缺少引文，已退回重查 1 次並補上來源。</p>}
  {exportable&&task.plan!=='free'?<button className="quiet" onClick={exportFile}><Download/>匯出 CSV</button>:<small>本次為免費查詢，可查看指數與來源。匯出需收費或研究方案。</small>}
 </div>
}
function Modal({label,onClose,children}:{label:string,onClose:()=>void,children:React.ReactNode}){
 const ref=useRef<HTMLDialogElement>(null)
 useEffect(()=>{ref.current?.showModal()},[])
 return <dialog ref={ref} onCancel={onClose} aria-label={label}><div className="spread"><h2>{label}</h2><button className="icon" onClick={onClose} aria-label="關閉"><X/></button></div>{children}</dialog>
}
const empty={member:{id:'M-013',alias:'林予安',available:10,held:0,used:0,quota:10,title:'免費會員'},people:[],tasks:[],events:[],history:[],applications:[],rules:{},regions:[]}
const isLocal=()=>typeof window!=='undefined'&&!!(window as any).realtyOffline
const storage=(k:string,v?:string)=>{try{if(v===undefined)return sessionStorage.getItem(k)||'';sessionStorage.setItem(k,v)}catch{}return ''}
const stored=(k:string,v?:string)=>{try{if(v===undefined)return localStorage.getItem(k)||'';localStorage.setItem(k,v)}catch{}return ''}
export default function Home(){
 const [page,tab]=useState(0),[data,update]=useState<Row>(empty),[q,input]=useState(questions[0]),[delay,setDelay]=useState(false)
 const [busy,setBusy]=useState(true),[loaded,ready]=useState(false),[error,problem]=useState(''),[toast,notice]=useState(''),[modal,open]=useState(''),[query,search]=useState(''),[channel,filter]=useState('全部'),[actor,choose]=useState('S4'),[result,show]=useState<Row|null>(null),[original,record]=useState(''),[local,setLocal]=useState(false),[batch,setBatch]=useState<Row[]>([])
 const lock=useRef(false),token=useRef(''),nonce=useRef(''),started=useRef(false)
 const m=data.member,t=data.active,pending=t?.state===WAIT||t?.state===TIME
 const current=data.applications.find((x:Row)=>x.member_id===m.id)
 const send=async(action:string,options:Row={},then?:(r:Row)=>void)=>{
  if(lock.current)return
  lock.current=true;setBusy(true);problem('');notice('')
  try{
   const payload={action,member:m.id,task:t?.task_id||'',...options}
   let r:Row
   if(isLocal())r=await (window as any).realtyOffline(payload,token.current)
   else{
    const resp=await fetch('/api/lab',{method:'POST',headers:{'Content-Type':'application/json','X-Realty-Demo':'1','X-Staff-Session':token.current},body:JSON.stringify(payload)})
    if(!resp.headers.get('content-type')?.includes('json'))throw Error('無法讀取回應，請確認連線後重試。')
    r=await resp.json()
   }
   if(r.error)throw Error(r.error)
   if(r.newToken||!r.isStaff){token.current=r.newToken||'';storage('g13staff',token.current)}
   if(action==='start'){record(r.active?.state==='BLOCKED'?'':options.question);setBatch(r.batch?.length>1?r.batch:[]);nonce.current='';setDelay(false)}
   else if(r.active?.task_id!==t?.task_id&&!batch.some((b:Row)=>b.task_id===r.active?.task_id)){record('');setBatch([])}
   stored('g13m',r.member.id);stored('g13t',r.active?.task_id||'')
   if(r.rpcLog)show(r.rpcLog)
   if(r.member.id!==m.id){show(null);record('');setBatch([])}
   update(r);ready(true)
   if(r.message)notice(r.message)
   then?.(r)
  }catch(e){problem((e as Error).message||'連線異常，請重試。')}
  finally{lock.current=false;setBusy(false)}
 }
 useEffect(()=>{if(started.current)return;started.current=true
 setLocal(isLocal());token.current=storage('g13staff')
 void send('view',{member:stored('g13m')||'M-013',task:stored('g13t')})
 },[])
 useEffect(()=>{if(!toast)return;const timer=setTimeout(()=>notice(''),3500);return ()=>clearTimeout(timer)},[toast])
 function go(n:number){tab(n);open('');filter('全部');search('');window.scrollTo({top:0})}
 function fresh(){nonce.current='';input(questions[0]);setDelay(false);setBatch([]);send('view',{task:''},()=>go(0))}
 function inspect(id:string,to=1){send('view',{task:id},()=>go(to))}
 function submit(){if(!q.trim())return;nonce.current||=crypto.randomUUID();send('start',{task:'',nonce:nonce.current,question:q.trim(),timeout:delay})}
 const audit=(t?data.history:data.events).filter((e:Row)=>channel==='全部'||(channel==='其他'?!['A2A','MCP'].includes(e.channel):e.channel===channel))
 const latest=data.tasks.slice(0,3)
 const waiting=data.applications.filter((r:Row)=>r.status==='pending')
 const list=data.tasks.filter((x:Row)=>(x.question+' '+x.task_id+' '+x.trace_id+' '+(x.area||'')).toLowerCase().includes(query.toLowerCase()))
 const currentOps=<div className="actions">{t?.state===WAIT&&<button className="primary" onClick={()=>go(0)}><MessageSquareText/>回到對話補件</button>}{t?.state===TIME&&<button className="primary" onClick={()=>send('retry')}><RefreshCw/>查原任務並重試</button>}{pending?<><button className="quiet" onClick={()=>send('cancel')}>取消並釋放額度</button><button className="link muted" onClick={()=>send('fail')}>模擬失敗</button></>:<button className="quiet" onClick={()=>send('verify')}><RotateCcw/>重查原任務</button>}</div>
 const quota=<section className="card quota"><div className="spread"><h3><WalletCards/>查詢額度</h3><button className="link" onClick={()=>open('member')}>會員資料</button></div><div className="numbers"><b>{m.available}</b><span> / {m.quota} 次可用</span></div><div className="meter"><i style={{width:100*m.available/m.quota+'%'}}/><em style={{width:100*m.held/m.quota+'%'}}/></div><div className="spread info"><span>已用 {m.used} 次</span><span>預留 {m.held} 次</span></div></section>
 const recent=<section className="card recent"><div className="spread"><h3><History/>最近任務</h3><button className="link" onClick={()=>go(1)}>查看全部</button></div>{!latest.length?<p className="empty">送出第一個問題後，這裡會保留任務紀錄。</p>:latest.map((x:Row)=><button key={x.task_id} className="entry" onClick={()=>inspect(x.task_id,0)}><span><b>{x.area||x.question}</b><small>{x.task_id}</small></span><State value={x.state}/></button>)}</section>
 const switcher=<div className="identity"><span className="avatar">{m.alias[0]}</span><span>{m.alias}<small>{m.title}</small></span><ChevronDown/></div>
 const logPanel=<><div className="spread tabs"><h3><ListChecks/>通訊與稽核</h3><div className="options">{['全部','MCP','A2A','其他'].map(c=><button className={channel===c?'sel':''} key={c} onClick={()=>filter(c)}>{c}</button>)}</div></div><EventList list={audit}/></>
 const out=t&&data.history.find((e:Row)=>e.channel==='A2A'&&e.payload.request)
 const currentSide=t&&<section className="card route"><div className="spread"><h3><Activity/>任務進度</h3><button className="link" onClick={()=>go(1)}>詳細紀錄</button></div>
 <div className="track"><div className="spread"><small>task_id</small><Id value={t?.task_id}/></div></div>
 {[
  ['接收問題','S1 整理條件，S2 檢查輸入'],
  [out?'跨組查詢':'停止派工',out?'S3 送交第 11 組（模擬）':'未傳送任何資料'],
  [stateNames[t.state],t.state===WAIT?'補件後沿用原編號':t.state===TIME?'原任務可重試':labels[t.balance]]
 ].map(([h,v],i)=><div key={i} className={'step '+(i===2&&pending?'waiting':'')}>{i===2&&pending?<Clock3/>:<CheckCircle2/>}<div><b>{h}</b><small>{v}</small></div></div>)}
 </section>
 return <><header className="top"><div className="bar">
 <button className="brand" onClick={()=>go(0)}><Mark/>房市智詢</button>
 <nav>{nav.map(([name,Icon],i)=><button key={name} aria-current={page===i?'page':undefined} className={page===i?'on':''} onClick={()=>go(i)}><Icon/>{name}</button>)}</nav>
 <button className="profile" onClick={()=>open('member')}>{switcher}</button>
 </div></header>
 <main>
 <div className="heading"><div><h1>{title[page]}</h1><p>{subtitle[page]}</p></div><div className="actions"><button className="quiet" onClick={()=>open('guide')}><HelpCircle/>操作說明</button>{(page===0&&t||page===1)&&<button className="primary" onClick={fresh}><Plus/>新查詢</button>}{page===3&&data.isStaff&&<button className="quiet" onClick={()=>send('staffOut')}>離開員工模式</button>}</div></div>
 {error&&<div className="warning" role="alert"><TriangleAlert/>{error}<button className="link" onClick={()=>send('view',{member:m.id,task:t?.task_id||''})}>重新整理</button></div>}
 {toast&&<div role="status" className="toast">{toast}</div>}
 <fieldset disabled={busy} aria-busy={busy}>
 {page===0&&<div className="columns"><div className="maincol">
 <section className="card chat">
 <div className="chathead"><div className="spread"><h2><span className="bot"><MessageSquareText/></span>房市問答</h2>{t?<State value={t.state}/>:<small>第 13 組 · S1</small>}</div></div>
 {!t?<><div className="intro"><Skyline/><h2>想了解哪裡的房價？</h2><p>試著選一個問題，或直接輸入。</p></div>
 <div className="samples">{questions.map((s,i)=><button key={s} onClick={()=>{input(s);nonce.current=''}} className={q===s?'pick':''}>{i===0?<MapPin/>:i===1?<Landmark/>:<ShieldCheck/>}<span>{s}</span><small>{samples[i]}</small></button>)}</div>
 <div className="composer"><textarea aria-label="輸入房價問題" value={q} maxLength={220} rows={2} placeholder="輸入房價問題，請勿填入個資" onChange={e=>{input(e.target.value);nonce.current=''}} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();submit()}}}/>
 <div className="spread"><label className="check"><input type="checkbox" checked={delay} onChange={e=>setDelay(e.target.checked)}/>模擬回應逾時</label><button className="primary" onClick={submit} disabled={!q.trim()||!loaded}><Send/>{busy?'處理中…':'送出問題'}</button></div></div></>:
 <div className="conversation"><div className="bubble">{original||t.question}</div>
 {batch.length>1&&<div className="batchbar"><small>本次已拆解為 {batch.length} 筆子查詢（點選切換檢視）：</small><div className="batchtabs">{batch.map((b:Row)=><button key={b.task_id} className={'quiet '+(t.task_id===b.task_id?'pick':'')} onClick={()=>inspect(b.task_id,0)}>{b.area||'未指定'} · {b.kind==='policy'?'政策':b.kind==='trend'?'趨勢':stateNames[b.state]||b.kind}<State value={b.state}/></button>)}</div></div>}
 {data.history.some((e:Row)=>e.payload?.response?.state===WAIT)&&<><div className="agentSay"><b>S1 · 使用者窗口</b><p>{t.report?.followup_question||'第 11 組需要地區才能查詢。你想看哪個城市？'}</p></div>{t.area&&<div className="bubble">{t.area}</div>}</>}
 {t.state===WAIT?<><div className="regions">{data.regions.map((area:string)=><button className="quiet" key={area} onClick={()=>send('resume',{area})}>{area}</button>)}</div><div className="note">已預留 1 次。點選地區即可接續同一筆任務。30 分鐘內重開頁面仍可補件。</div><div className="actions"><button className="quiet" onClick={()=>send('cancel')}>取消並釋放額度</button><button className="link" onClick={()=>go(1)}>查看第 11 組回傳</button></div></>:t.state===DONE?<Report key={t.task_id+m.preference} task={t} preference={m.preference} exportable={!!m.exportable}/>:<div className="agentSay"><b>{stateNames[t.state]}</b><p>{t.state==='EXPIRED'?'補件期限已過，預留額度已釋放。':t.report?.message||'原任務已取消，預留額度已釋放。'}</p>{t.state===TIME?currentOps:<button className="primary" onClick={fresh}>重新提問</button>}</div>}
 </div>}
 </section>
 </div><aside>{quota}{t?currentSide:<section className="card hints"><h3><Layers/>本次展示</h3><div className="hint"><b>會員端 · 第 13 組</b><p>檢查權益、預留額度，必要時向會員追問。</p></div><div className="hint"><b>查詢端 · 第 11 組</b><p>以模擬資料回傳報告與來源，缺少地區時暫停任務。</p></div></section>}{(latest.length>0||t)&&recent}</aside></div>}
 {page===1&&<div className="columns reverse"><aside><section className="card"><div className="spread"><h3><Inbox/>任務清單</h3><button className="icon" aria-label="重新整理清單" onClick={()=>send('view')}><RefreshCw/></button></div><div className="find"><Search/><input placeholder="問題、城市或編號" aria-label="搜尋任務" value={query} onChange={e=>search(e.target.value)}/></div>
 {!list.length&&<p className="empty">沒有符合的任務。</p>}<div className="scroll">{list.map((x:Row)=><button key={x.task_id} className={'entry '+(t?.task_id===x.task_id?'selected':'')} onClick={()=>inspect(x.task_id)}><span><b>{x.area||x.question}</b><small>{x.task_id}</small></span><State value={x.state}/></button>)}</div></section>{quota}</aside>
 <section className="card">{!t?<><h2>選取一筆任務</h2><p className="note">可從清單開啟之前的對話，也可以先送出一個問題。</p><button className="primary" onClick={fresh}>開始查詢</button><hr/>{logPanel}</>:<>
 <div className="spread wide"><h2>{t.question}</h2><State value={t.state}/></div>
 <div className="meta"><div><small>task_id</small><Id value={t.task_id}/></div><div><small>trace_id</small><Id value={t.trace_id}/></div><div><small>額度結算</small><b>{labels[t.balance]}</b></div></div>
 <p className="mono rawState">{t.state} · {fmt(t.changed)}</p>
 {currentOps}
 {t.state===DONE&&<button className="link gapTop" onClick={()=>go(0)}><FileText/>查看回答與引用</button>}
 <hr/>
 {out?<details className="compare" open><summary><ShieldCheck/>跨組資料去識別化<ChevronDown/></summary>
 <div className="pairs"><div><small>第 13 組內部</small><b>{m.alias} · {m.id}</b><p>{original||t.question}</p></div>
 <div><small>第 11 組收到的條件</small><b>{t.area||'未指定地區'} · 2021–2025</b><p>信義房價指數 · 不含會員身分與原句</p></div></div>
 <details><summary><Braces/>檢查實際送出的 JSON<ChevronDown/></summary>
 {data.history.filter((e:Row)=>e.channel==='A2A'&&e.payload.request).map((e:Row)=><Json key={e.seq} data={e.payload.request}/>)}</details>
 </details>:<div className="note">本次在第 13 組攔截，沒有送出跨組封包。</div>}
 <hr/>{logPanel}</>}</section></div>}
 {page===2&&<div className="columns reverse"><aside><section className="card"><h3><Network/>選擇 Agent</h3><div className="agents">{Object.keys(roleNames).map(k=><button key={k} onClick={()=>{choose(k);show(null)}} className={actor===k?'selected':''}><b>{k}</b>{roleNames[k]}<ChevronRight/></button>)}</div></section>
 <section className="card"><h3><LockKeyhole/>權限邊界</h3><p className="note">Agent 只能使用後端許可的工具。知識庫和會員資料表都不提供直接讀寫。</p><small>對外 MCP 只提供示範能力與任務狀態查詢。</small></section></aside>
 <section className="card"><h2>{actor} · {roleNames[actor]}</h2><p className="note">選一項工具，查看後端的實際回應。</p>
 <div>{data.rules[actor]?.filter((x:Row)=>x.name!=='propose_plan').map((item:Row)=><div className="tool" key={item.name}><span><b>{item.label}</b><small className="mono">{item.name}</small></span><button className="primary" onClick={()=>send('tool',{actor,name:item.name})}><Play/>執行</button></div>)}</div>
 {actor==='S2'&&<small>兩個測試分別使用敏感標記及一筆有效的模擬來源。</small>}
 {actor==='S4'&&<button className="link gapTop" onClick={()=>open('member')}>透過會員資料提出研究方案申請</button>}
 <div className="tool danger"><span><b>嘗試直接寫入知識庫</b><small className="mono">write_knowledge</small></span><button className="quiet" onClick={()=>send('tool',{actor,name:'write_knowledge'})}><ShieldAlert/>測試越權</button></div>
 {result&&<div aria-live="polite" className="rpc"><div className="spread"><b>{result.response.result?.isError?'存取遭拒 · ACL_DENIED':'呼叫成功'}</b><small>{result.elapsed_ms} ms</small></div><p>{result.response.result?.isError?'權限檢查已攔截，沒有寫入知識庫。':Object.entries(result.response.result?.structuredContent||{}).map(([k,v])=>((({quota:'總額度',reserved:'預留',used:'已用',flagged:'標記敏感',matched:'來源相符',preference:'偏好',available:'可用',can_export:'可匯出',plan:'方案',events:'事件數',blocked:'拒絕數'} as Row)[k]||k)+' '+(typeof v==='boolean'?(v?'是':'否'):v))).join('　')}</p>
 <details><summary><Braces/>JSON-RPC 請求與回應<ChevronDown/></summary><Json data={result}/></details></div>}
 <hr/><h3>最近的 MCP 通訊</h3><EventList list={data.events.filter((e:Row)=>e.channel==='MCP').slice(0,12)}/></section></div>}
 {page===3&&(!data.isStaff?<section className="card access"><span className="bot"><UserRoundCheck/></span><h2>進入員工工作台</h2><p>以審核員 E-001 的示範身分，核准或退回研究會員申請。</p><p>員工模式限時 30 分鐘。這是教學用角色切換，沒有串接正式員工登入。</p><button className="primary" onClick={()=>send('staffIn')}>進入員工模式</button></section>:<div className="columns"><div className="maincol">
 <section className="card"><div className="spread"><h2><ClipboardList/>待審核申請 · {waiting.length}</h2><button className="icon" aria-label="重新整理申請" onClick={()=>send('view')}><RefreshCw/></button></div>
 {!waiting.length&&<div className="noRequests"><CheckCircle2/><h3>沒有待審核的申請</h3><p>點右上角會員資料，選免費或收費會員就能提出研究方案申請。</p><button className="quiet" onClick={()=>open('member')}>會員資料</button></div>}
 {waiting.map((r:Row)=><div className="req" key={r.id}><div className="spread"><b>{r.alias} · 研究會員申請</b><State value={r.status}/></div><small>{r.id} · {fmt(r.at)}</small><p>S4 申請摘要：申請執行六都房價指數趨勢統計，僅使用展示資料。請由審核員確認研究用途。</p><div className="actions"><button className="primary" onClick={()=>send('review',{id:r.id,decision:'approved'})}><Check/>核准方案</button><button className="quiet" onClick={()=>send('review',{id:r.id,decision:'declined'})}>退回補件</button></div></div>)}
 </section><section className="card"><h2><Database/>會員名冊</h2><div className="tablewrap"><table><thead><tr><th>會員</th><th>方案</th><th>已用</th><th>預留</th><th>額度</th></tr></thead><tbody>{data.people.map((x:Row)=><tr key={x.id}><td>{x.alias}<small>{x.id}</small></td><td>{x.title}</td><td>{x.used}</td><td>{x.held}</td><td>{x.quota}</td></tr>)}</tbody></table></div><small>額度為展示設定。切換會員可查看各自的查詢與稽核紀錄。</small></section></div>
 <aside><section className="card"><h3><History/>審核紀錄</h3>{data.applications.filter((r:Row)=>r.status!=='pending').map((r:Row)=><div className="entry" key={r.id}><span>{r.alias}<small>{r.id}</small></span><State value={r.status}/></div>)}{!data.applications.some((r:Row)=>r.status!=='pending')&&<p className="empty">完成審核後，結果會列在這裡。</p>}</section>
 <section className="card"><h3><ShieldCheck/>審核員 E-001</h3><p className="note">S4 只提出申請。核准後由後端變更方案，在途任務沿用原方案。</p></section></aside></div>)}
 </fieldset>
 <footer>第 13 組 · 會員查詢平台與管控系統<span>{local?'離線 SQLite':'雲端 D1'}　／　規則式 Agent　／　第 11 組模擬服務</span></footer>
 </main>
 {modal==='member'&&<Modal label="會員資料" onClose={()=>open('')}><p className="note">切換示範會員，各自保有任務與額度。</p>
 <div className="members">{data.people.map((x:Row)=><button key={x.id} disabled={busy} className={x.id===m.id?'selected':''} onClick={()=>{send('view',{member:x.id,task:''},()=>{input(questions[0]);nonce.current='';setDelay(false);open('');go(0)})}}><span className="avatar">{x.alias[0]}</span><span><b>{x.alias}</b><small>{x.id} · {x.title}</small></span>{x.id===m.id&&<Check/>}</button>)}</div>
 <hr/><div className="spread"><b>預設顯示</b><div className="options">{['趨勢圖','數據表'].map(x=><button disabled={busy} className={m.preference===x?'sel':''} key={x} onClick={()=>send('preference',{value:x})}>{x}</button>)}</div></div>
 <hr/><h3>研究會員</h3><p className="note">申請以六都房價指數做趨勢統計。示範方案提供 50 次查詢及 CSV 匯出。</p>
 {m.plan==='research'?<State value="approved"/>:current?.status==='pending'?<div className="spread"><State value="pending"/><button className="link" onClick={()=>go(3)}>前往員工工作台</button></div>:<><button disabled={busy} className="primary" onClick={()=>send('apply',{task:''},()=>open(''))}>{current?.status==='declined'?'補件並重新申請':'申請研究會員'}</button></>}
 {error&&<p role="alert">{error}</p>}</Modal>}
 {modal==='guide'&&<Modal label="操作說明" onClose={()=>open('')}><ol className="guide"><li><b>同一筆任務補地區</b><p>送出預設問題，在待補地區時重新整理。選台北市，核對任務編號與額度，再點來源。</p></li><li><b>查看跨組與逾時紀錄</b><p>在任務追蹤展開 JSON。新查詢勾選模擬逾時，再重試或取消，觀察預留額度。</p></li><li><b>測試 Agent 權限</b><p>進入 Agent 與 MCP，先執行 S4 的用量工具，再測試越權。</p></li><li><b>人工審核</b><p>從右上角會員資料申請研究會員，再進入員工工作台核准或退回。</p></li></ol>
 <p className="note">示範涵蓋六都、2021–2025 年，問題由規則分類，支援一句多題合規自動拆解。指數與政策均為虛構，請勿輸入真實個資。第 11 組尚未正式連線。</p><div className="actions"><button className="primary" onClick={()=>open('')}>知道了</button>{local&&<button className="quiet" onClick={()=>{try{localStorage.clear();sessionStorage.clear()}catch{}location.reload()}}>清除本機紀錄</button>}</div></Modal>}
 </>
}
