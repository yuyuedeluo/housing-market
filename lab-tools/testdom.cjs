const {JSDOM,VirtualConsole}=require('jsdom')
const fs=require('fs'),assert=require('assert').strict
const html=fs.readFileSync('../房市智詢_跨組互動版.html','utf-8')
let window,doc,cache=new Map(),errors=[]
const virtualConsole=new VirtualConsole()
virtualConsole.on('jsdomError',e=>{if(!e.message.includes('Could not parse CSS')){errors.push(e.message);console.error(e.message.substring(0,160))}})
virtualConsole.on('error',e=>{console.error(e)})
function start(){
 const dom=new JSDOM(html,{url:'file:///demo.html',runScripts:'dangerously',virtualConsole,pretendToBeVisual:true,beforeParse(w){
   Object.defineProperty(w,'localStorage',{value:{getItem:k=>cache.get(k),setItem:(k,v)=>cache.set(k,v)}})
   Object.defineProperty(w,'sessionStorage',{value:{getItem:k=>cache.get(k),setItem:(k,v)=>cache.set(k,v)}})
   w.TextDecoder=TextDecoder;w.TextEncoder=TextEncoder;w.ResizeObserver=class{observe(){}disconnect(){}unobserve(){}}
   w.scrollTo=()=>{};w.HTMLDialogElement.prototype.showModal=function(){this.open=true};w.structuredClone=structuredClone
 }})
 window=dom.window;doc=dom.window.document
}
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
async function wait(f,msg){for(let i=0;i<100;i++){if(f())return;await sleep(25)}throw Error(msg+' '+doc.body.textContent.slice(0,520))}
const has=s=>doc.getElementById('root').textContent.includes(s)
const find=s=>Array.from(doc.querySelectorAll('button')).find(b=>b.textContent.includes(s)&&!b.disabled)
async function click(s){await wait(()=>find(s),'button '+s);find(s).click();await sleep(180)}
async function main(){
 start();await click('送出問題');await wait(()=>has('待補地區'),'wait')
 const id=doc.querySelector('.mono.link').textContent
 console.log('loaded',id)
 window.close();start();await wait(()=>has(id),'persist')
 await click('台北市');await wait(()=>has('來源 1'),'result')
 assert(has(id));await click('來源 1');assert(has('record_ref'))
 await click('任務追蹤');assert(has('TASK_STATE_COMPLETED'))
 await click('重查原任務');assert(has('已用 1 次'))
 await click('Agent 與 MCP');await click('執行');assert(has('呼叫成功'))
 await click('測試越權');assert(has('ACL_DENIED'))
 await click('林予安');await click('申請研究會員');await click('員工工作台');await click('進入員工模式')
 await click('核准方案');assert(has('已核准'))
 await click('會員查詢');await click('趨勢與政策')
 doc.querySelector('input[type=checkbox]').click();await sleep(50);await click('送出問題');await wait(()=>has('回應逾時'),'timeout')
 await click('查原任務並重試');assert(has('來源 2'));assert(has('匯出 CSV'))
 await click('新查詢');await click('預測拒答');await click('送出問題');await wait(()=>has('超出範圍'),'reject')
 await click('新查詢')
 const ta=doc.querySelector('textarea')
 const setter=Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype,'value').set
 setter.call(ta,'台北市跟高雄市近五年房價怎麼變？')
 ta.dispatchEvent(new window.Event('input',{bubbles:true}))
 await sleep(80);await click('送出問題');await wait(()=>has('本次已拆解為 2 筆子查詢'),'multi')
 assert(has('台北市'));assert(has('高雄市'))
 if(errors.length)throw Error(errors.join(';'))
 console.log('PASS offline bundled HTML DOM interaction on SQLite-WASM, reload, trace, sources, denied tool, review, timeout, retry, rejection and multi-query')
 window.close()
}
main().catch(e=>{console.error(e.stack?.slice(0,600),doc?.getElementById('root').textContent.slice(0,500));window?.close();process.exitCode=1})
