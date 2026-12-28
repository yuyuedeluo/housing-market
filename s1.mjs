import {readFileSync} from 'node:fs'
export function loadS1(url){
 const parsed=JSON.parse(readFileSync(url,'utf8'))
 if(parsed.model!=='char-nb-v1'||parsed.threshold!==1.25||typeof parsed.weights!=='object'||Object.keys(parsed.weights).length>10000)throw Error('Unknown S1 model')
 return function suggest(text){
  const s=Array.from(text.replaceAll('臺','台').replaceAll(' ',''))
  let score=0
  for(const n of [1,2])for(let i=0;i+n<=s.length;i++){
   const token=s.slice(i,i+n).join('')
   const w=parsed.weights[token]
   if(Number.isFinite(w))score+=Math.max(-5,Math.min(5,w))
  }
  return score>=parsed.threshold?'policy':score<=-parsed.threshold?'trend':'abstain'
 }
}
