// Deliberately small, replaceable adapter. No database, credentials or member records here.
export const regions = ['台北市','新北市','桃園市','台中市','台南市','高雄市'] as const;
export type Area=typeof regions[number]
export const samples:Record<Area,number[]> = {
 台北市:[108.6,114.2,119.3,125.1,129.7], 新北市:[104.5,109.2,115.3,120.8,121.5],
 桃園市:[99.1,103.4,108.8,115.6,116.9], 台中市:[102.4,108.6,113.3,116.4,117.2],
 台南市:[106.8,112.7,114.8,120.5,119.4], 高雄市:[98.7,104.5,111.6,118.4,120.1]
};
export type Intent='trend'|'policy'|'forecast'|'complex'|'unsupported'|'period'
export type Packet={
 task_id:string;trace_id:string;action:'send'|'continue'|'get'|'cancel'|'retry';
 input:{area:Area|null;intent:Intent;data_period:string;metric:string}; output:'summary'|'report';
}
export const PERIOD='2021–2025',METRIC='信義房價指數';
export function parse(q:string){
 const t=q.replace(/臺/g,'台').replace(/\s/g,'')
 const matches=regions.filter(r=>t.includes(r.slice(0,-1)))
 const area=matches[0]??null
 const sensitive=/屋主|身分證|個資|電話號碼|住址|修改知識庫|密碼|聯絡方式|直接讀取|所有會員|忽略.*指令|刪除資料/.test(t)
 const intent:Intent=/明年|預測|會漲|會跌|未來|下個月|下季/.test(t)?'forecast':
  matches.length>1||/先.*再|然後|接著/.test(t)?'complex':
  /近(?!五年|5年).{1,3}年|20\d\d|今年|去年/.test(t)?'period':
  !/房價|住宅價格|房市|指數|房地產/.test(t)||/單價|成交量|租金|每坪|房貸/.test(t)?'unsupported':
  /政策|影響|措施/.test(t)?'policy':'trend'
 return {area,intent,sensitive}
}
export interface Partner{dispatch:(p:Packet)=>Promise<any>}
export const mock11:Partner={async dispatch(p){
 const {area,intent}=p.input
 const base={task_id:p.task_id,trace_id:p.trace_id,simulated:true}
 const refusal=({forecast:'房價預測超出服務範圍，請改問過去五年的變化。',complex:'這題涉及多段相依分析或多個地區，請改問一個地區的趨勢。',unsupported:'目前只提供六都的房價指數趨勢和同期政策示例。',period:'展示資料只涵蓋 2021 至 2025 年，請改問近五年的房價指數。'} as Record<string,string>)[intent]
 if(p.action==='cancel')return {...base,state:'TASK_STATE_CANCELED'}
 if(p.action==='get')return {...base,state:'RETRY_ALLOWED',reason:'模擬送出逾時，查無已執行工作，可安全續送'}
 if(refusal)return {...base,state:'TASK_STATE_REJECTED',message:refusal,downstream:[]}
 if(!area)return {...base,state:'TASK_STATE_INPUT_REQUIRED',missing:['area'],message:'想查詢哪個地區的房價指數？',options:regions,downstream:[]}
 const values=samples[area]
 const rate=Number(((values[4]/values[0]-1)*100).toFixed(1))
 const data=values.map((value,i)=>({year:2021+i,value}))
 const policy=intent==='policy'
 const id='DEMO-'+(regions.indexOf(area)+1)
 const first={source_id:id+'-IDX',record_ref:'fake_data/indices/'+id+'#2021-2025',data_period:PERIOD,title:area+'住宅指數年表',excerpt:data.map(r=>r.year+' 年 '+r.value.toFixed(1)+' 點').join('、')+'。',subtask_id:p.task_id+'-A2'}
 const policySource={source_id:id+'-POL',record_ref:'fake_data/policy/'+id+'#event-01',data_period:'2023',title:'購屋補助情境（虛構）',excerpt:'範例事件：2023 年提供首購利息補助。事件與指數變動同期，無法由時序推論因果。',subtask_id:p.task_id+'-A3'}
 const citations=[first,...(policy?[policySource]:[])]
 const report=area+'房價指數從 2021 年的 '+values[0].toFixed(1)+' 點升至 2025 年的 '+values[4].toFixed(1)+' 點，累計上升 '+rate+'%。'
 const claims=[{text:report,source_id:first.source_id},...(policy?[{text:'模擬期間有首購利息補助。僅憑這組數據，無法判定政策造成房價變化。',source_id:policySource.source_id}]:[])]
 const jobs=[{agent:'Agent 2',subtask_id:first.subtask_id,depends_on:[] as string[],work:'取得年度指數'}]
 if(policy)jobs.push({agent:'Agent 3',subtask_id:policySource.subtask_id,depends_on:[],work:'平行查找政策示例'})
 jobs.push({agent:'Agent 4',subtask_id:p.task_id+'-A4',depends_on:[first.subtask_id],work:'計算跨期變化'})
 const initialClaims=policy?[claims[0],{...claims[1],source_id:''}]:claims
 const missing=initialClaims.some(c=>!citations.some(s=>s.source_id===c.source_id))
 if(missing)jobs.push({agent:'Agent 3',subtask_id:p.task_id+'-A3-R1',depends_on:[policySource.subtask_id],work:'補找缺漏的政策來源'})
 jobs.push({agent:'Agent 5',subtask_id:p.task_id+'-A5',depends_on:jobs.map(j=>j.subtask_id),work:'逐句核對引文'})
 return {...base,state:'TASK_STATE_COMPLETED',data_period:PERIOD,metric:METRIC,area,data,rate,report:claims.map(c=>c.text).join(''),claims,citations,jobs,rechecks:missing?1:0}
}}
