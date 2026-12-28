const fs=require("node:fs"),p=process.cwd(),es=require(p+"/node_modules/esbuild")
const read=x=>fs.readFileSync(x,'utf8')
const wasm=fs.readFileSync('../lab-tools/node_modules/sql.js/dist/sql-wasm.wasm').toString('base64')
const schema=fs.readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort().map(n=>read('drizzle/'+n)).join('\n')
const build=es.buildSync({stdin:{contents:read('../lab-tools/offline.js'),resolveDir:p},jsx:'automatic',bundle:true,platform:'browser',format:'iife',target:'es2022',minify:true,legalComments:'inline',write:false,define:{'process.env.NODE_ENV':'"production"',WASM:JSON.stringify(wasm),SCHEMA:JSON.stringify(schema)},external:['fs','path','crypto']})
const js=build.outputFiles[0].text
const html='<!doctype html><html lang="zh-Hant-TW"><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>房市智詢 · 跨組互動展示</title><style>'+read('app/globals.css')+'</style><body><div class="warning" id="offline-warning" hidden>瀏覽器不允許儲存，目前資料只會保留到關閉頁面。</div><div id="root">正在開啟本機 SQLite…</div><script>'+js.replace(/<\/script/gi,'<\\/script')+'</script></body></html>\n<!--\n'+read('../lab-tools/node_modules/sql.js/LICENSE')+'\n'+read('node_modules/lucide-react/LICENSE')+'\n-->'
fs.writeFileSync('../房市智詢_跨組互動版.html',html)
fs.mkdirSync('../github-pages',{recursive:true})
fs.writeFileSync('../github-pages/index.html',html)
console.log('offline bytes',html.length)
