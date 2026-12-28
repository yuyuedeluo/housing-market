import { DatabaseSync } from 'node:sqlite'
import { readFileSync,readdirSync } from 'node:fs'
export function database(file=':memory:'){
 const raw=new DatabaseSync(file)
 raw.exec('PRAGMA foreign_keys=ON')
 raw.exec('CREATE TABLE IF NOT EXISTS local_migrations(name TEXT PRIMARY KEY)')
 for(const f of readdirSync('drizzle').filter(p=>p.endsWith('.sql')).sort()){
   if(!raw.prepare('SELECT name FROM local_migrations WHERE name=?').get(f)){
    raw.exec(readFileSync('drizzle/'+f,'utf-8'))
    raw.prepare('INSERT INTO local_migrations(name) VALUES (?)').run(f)
   }
 }
 return {raw,prepare(s){const q=raw.prepare(s);let args=[]
 return {bind(...a){args=a;return this},first(){return q.get(...args)},all(){return {results:q.all(...args)}},run(){return q.run(...args)}}},async batch(list){raw.exec('BEGIN IMMEDIATE');try{const r=list.map(s=>s.run());raw.exec('COMMIT');return r}catch(e){raw.exec('ROLLBACK');throw e}}}
}
