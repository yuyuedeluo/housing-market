import {createServer} from 'node:http'
import {fileURLToPath} from 'node:url'
import {readFileSync} from 'node:fs'
import {run,rpc,LabError,parse} from './engine.mjs'
import {loadS1} from './s1.mjs'
const s1=process.argv.includes('--s1')?loadS1(new URL('./s1-weights.json',import.meta.url)):null
import {database} from './site/tests/storage.mjs'
const base=fileURLToPath(new URL('./',import.meta.url))
process.chdir(base+'/site')
const data=database(base+'/members.sqlite')
const html=readFileSync(base+'/index.html','utf8').replaceAll('規則式 Agent',s1?'S1 小模型＋規則':'規則式 Agent')
const port=Number(process.env.PORT||8313),host='127.0.0.1'
const server=createServer(async(req,res)=>{
 const out=(x,status=200)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(x))}
 if(req.headers.host!==host+':'+port)return out({error:'Only loopback accepted'},403)
 if(req.method==='GET'&&req.url==='/'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});res.end(html);return}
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
  // Classifier is advisory. It can only refine a trend into a policy question.
  // Scope, permission and privacy checks remain in the server.
  if(s1&&input.action==='start'&&typeof input.question==='string'&&input.question.length<=210){
   const spec=parse(input.question)
   if(!spec.sensitive&&spec.intent==='trend'&&s1(input.question)==='policy')input.question+='（政策）'
  }
  return out(await run(data,input,req.headers['x-staff-session']||''))
 }catch(e){return out({error:e instanceof LabError?e.message:'請確認輸入或重新整理'},400)}
})
server.listen(port,host,()=>console.log('房市智詢 · 僅本機 http://'+host+':'+port+'  |  以 Ctrl+C 停止'))
