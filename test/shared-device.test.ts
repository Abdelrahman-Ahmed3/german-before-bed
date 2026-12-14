import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sessionMatches, offlineAccount } from '../src/session.ts'
import { apiBase } from '../shared/api.ts'
import { fixture } from './fixture.ts'
import worker from '../worker/index.ts'

test('a different tab, sign-out or missing browser marker cannot restore the previous learner offline',()=>{
  assert.equal(offlineAccount('owner','owner'),'owner')
  assert.equal(offlineAccount('owner','learner'),'')
  assert.equal(offlineAccount('owner',null),'')
  assert.equal(offlineAccount(null,'learner'),'')
})

test('shared browser rechecks reminders and queued work after a switch, with no cross-account write', async t=>{
  const {db,sqlite}=fixture()
  const second=crypto.randomUUID()
  sqlite.prepare('INSERT INTO accounts(account, passed) VALUES(?,1)').run(second)
  sqlite.prepare('INSERT INTO settings(account) VALUES(?)').run(second)
  sqlite.prepare("INSERT INTO cutoff_history(account,effective_at,cutoff) VALUES(?,0,'02:00')").run(second)
  const allow={limit:async()=>({success:true})}
  const env={DB:db,GOOGLE_CLIENT_ID:'local',GOOGLE_CLIENT_SECRET:'fixture',OWNER_EMAIL:'owner@example.org',
    PUBLIC_SIGNUP:'1',TURNSTILE_SECRET:'fixture',TURNSTILE_SITE_KEY:'fixture',API_LIMIT:allow,READ_LIMIT:allow,WRITE_LIMIT:allow} as any
  const tokens=new Map<string,string>()
  for (const account of ['owner',second]) {
    const token=Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url')
    tokens.set(account,token)
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))
    sqlite.prepare('INSERT INTO sessions VALUES(?,?,?)').run(Buffer.from(digest).toString('base64url'),Date.now()+60000,account)
  }
  const origin='https://study.example'
  let active='owner'
  t.mock.method(globalThis,'fetch',async(path:string, init:RequestInit={})=>{
    const headers=new Headers(init.headers)
    headers.set('cookie','__Host-study_session='+tokens.get(active))
    return worker.fetch(new Request(origin+path,{...init,headers}),env)
  })
  const state=async()=> (await fetch(apiBase+'state')).json()
  const lessonId=(await state()).lessons[0].id
  const pending=JSON.stringify({id:crypto.randomUUID(),lessonId,homework:'First learner only',status:'completed',happenedAt:Date.now()})
  const sync=()=>fetch(apiBase+'progress',{method:'POST',headers:{origin,'Content-Type':'application/json','X-Study-Account':'owner'},body:pending})
  assert(await sessionMatches('owner'))
  active=second
  assert(!await sessionMatches('owner'))
  assert(await sessionMatches(second))
  assert.equal((await sync()).status,409)
  assert.equal((await state()).lessons[0].homework,null)
  assert.equal((await state()).passed,true)
  active='owner'
  assert.equal((await sync()).status,200)
  assert.equal((await state()).lessons[0].homework,'First learner only')
  assert.equal((await state()).passed,false)
  active=second
  assert.equal((await state()).lessons[0].homework,null)
  active=''
  assert(!await sessionMatches('owner'))
  assert(!await sessionMatches(second))
})
