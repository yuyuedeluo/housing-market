import {createServer} from 'node:http'
import {fileURLToPath} from 'node:url'
import {readFileSync} from 'node:fs'
import {run,rpc,LabError,createLLMClient,createLocalS1Advisor} from './engine.mjs'
import {loadS1} from './s1.mjs'
import {database} from './site/tests/storage.mjs'

const args=process.argv.slice(2)
const argValue=(prefix)=>{const found=args.find(a=>a.startsWith(prefix));return found?found.slice(prefix.length):''}
const useLocalS1=args.includes('--s1')
const llmUrl=(argValue('--llm-url=')||process.env.S1_LLM_URL||'').trim()
const llmToken=(argValue('--llm-token=')||process.env.S1_LLM_TOKEN||'').trim()
const llmTimeout=Number(process.env.S1_LLM_TIMEOUT_MS||10000)
const wantLLM=args.includes('--s1-llm')||!!argValue('--llm-url=')

const localAdvisor=useLocalS1?createLocalS1Advisor(loadS1(new URL('./s1-weights.json',import.meta.url))):null
let llmClient=null
if(wantLLM){
 if(!llmUrl){
  console.error('[S1 LLM] 已指定 --s1-llm 但尚未設定 S1_LLM_URL，暫時退回'+(localAdvisor?'本地小模型＋規則':'規則')+'模式。')
 }else{
  llmClient=createLLMClient({url:llmUrl,token:llmToken,timeoutMs:llmTimeout,fallback:localAdvisor})
 }
}
const advisor=llmClient||localAdvisor
const modeLabel=advisor?advisor.label:'規則式 Agent'

const base=fileURLToPath(new URL('./',import.meta.url))
process.chdir(base+'/site')
const data=database(base+'/members.sqlite')
const rawHtml=readFileSync(base+'/index.html','utf8')
const html=rawHtml
 .replace('<script>','<script>window.__REALTY_SERVER__=true;</script><script>')
 .replace('<title>房市智詢 · 跨組互動展示</title>','<title>房市智詢 · 本機版</title>')
 .replaceAll('雲端 D1','本機 SQLite')
 .replaceAll('規則式 Agent',modeLabel)
 .replace(rawHtml.includes('.LLM{')?'__NOOP__':'.A2A{color:#345f9a;background:#eaf1fc}','.A2A{color:#345f9a;background:#eaf1fc}.LLM{color:#6a3ea1;background:#f3ecff}')
const port=Number(process.env.PORT||8313),host='127.0.0.1'
const server=createServer(async(req,res)=>{
 const out=(x,status=200)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(x))}
 if(req.headers.host!==host+':'+port)return out({error:'Only loopback accepted'},403)
 if(req.method==='GET'&&req.url==='/'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});res.end(html);return}
 if(req.method==='GET'&&req.url==='/api/llm-status'){
  const health=llmClient?await llmClient.health(2500):null
  return out({mode:llmClient?'s1-llm':localAdvisor?'s1-local':'rule',label:modeLabel,cloud_enabled:!!llmClient,endpoint:llmClient?.endpoint||null,local_nb_enabled:!!localAdvisor,health})
 }
 if(req.method!=='POST'||!['/api/lab','/mcp'].includes(req.url))return out({error:'Not found'},404)
 if((req.headers.origin&&req.headers.origin!=='http://'+host+':'+port)||!req.headers['content-type']?.includes('application/json'))return out({error:'Expected local JSON request'},403)
 try{
  let text='';req.setEncoding('utf-8')
  for await(const chunk of req){text+=chunk;if(text.length>4000)return out({error:'Input too long'},413)}
  const input=JSON.parse(text)
  if(req.url==='/mcp'){
    const result=await rpc('observer',input,{profile:null},async id=>data.prepare('SELECT t.task_id,t.state,q.status AS quota FROM tasks t JOIN quota_ledger q ON t.task_id=q.task_id WHERE t.task_id=?').bind(id).first())
    if(result===null){res.writeHead(202);res.end();return}
    return out(result)
  }
  if(req.headers['x-realty-demo']!=='1')return out({error:'Browser UI required'},403)
  // LLM / classifier is advisory only. Scope, permission and privacy checks remain in the server.
  return out(await run(data,input,req.headers['x-staff-session']||'',undefined,advisor||undefined))
 }catch(e){return out({error:e instanceof LabError?e.message:'請確認輸入或重新整理'},400)}
})
server.listen(port,host,()=>{
 console.log('房市智詢 · 僅本機 http://'+host+':'+port+'  |  以 Ctrl+C 停止')
 console.log('S1 模式：'+modeLabel+(llmClient?' ('+llmClient.endpoint+')':''))
 if(llmClient){
  llmClient.health(2500).then(h=>{
   if(h.ok)console.log('[S1 LLM] 雲端推論服務就緒：'+(h.model||'unknown')+' ('+(h.device||'unknown')+')')
   else console.log('[S1 LLM] 雲端服務目前無法連線（'+h.reason+'），查詢時將自動退回'+(localAdvisor?'本地小模型＋規則':'規則')+'模式')
  })
 }
})
