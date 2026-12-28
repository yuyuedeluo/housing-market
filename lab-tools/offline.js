import React from "react"
import {createRoot} from 'react-dom/client'
import Home from './app/page'
import {run} from './server/lab'
import init from "../lab-tools/node_modules/sql.js/dist/sql-wasm.js"
const bytes=b=>Uint8Array.from(atob(b),c=>c.charCodeAt(0))
const encode=b=>{let s='';for(let i=0;i<b.length;i+=8192)s+=String.fromCharCode(...b.subarray(i,i+8192));return btoa(s)}
const cacheKey='realty13-20261228-v1'
let cache
async function boot(){
 if(window.__REALTY_SERVER__){
  createRoot(document.getElementById('root')).render(React.createElement(Home))
  return
 }
 const SQL=await init({wasmBinary:bytes(WASM)})
 let storage=true
 function getDb(){
  let snapshot=cache
  try{if(storage)snapshot=localStorage.getItem(cacheKey)||snapshot}catch{storage=false}
  const raw=new SQL.Database(snapshot?bytes(snapshot):null)
  if(!snapshot)raw.run(SCHEMA)
  raw.run('PRAGMA foreign_keys=ON')
  return {prepare(s){let args=[]; const all=()=>{let q=raw.prepare(s);try{q.bind(args);const r=[];while(q.step())r.push(q.getAsObject());return r}finally{q.free()}}
   return {bind(...a){args=a;return this},first(){return all()[0]},all(){return {results:all()}},run(){raw.run(s,args)}}},
   async batch(list){raw.run('BEGIN');try{for(const s of list)s.run();raw.run('COMMIT')}catch(e){raw.run('ROLLBACK');throw e}},
   finish(){cache=encode(raw.export());raw.close();try{if(storage)localStorage.setItem(cacheKey,cache)}catch{storage=false}if(!storage)document.getElementById('offline-warning').hidden=false}
  }
 }
 window.realtyOffline=async(payload,token)=>{
  const action=async()=>{const db=getDb();try{return await run(db,payload,token)}finally{db.finish()}}
  return navigator.locks?.request?await navigator.locks.request(cacheKey,action):await action()
 }
 createRoot(document.getElementById('root')).render(React.createElement(Home))
}
boot().catch(e=>{document.getElementById('root').textContent='離線資料庫未啟動，請使用最新版 Chrome 或 Edge 開啟本機 HTML。'+e.message})
