import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './fixture.ts'
import worker from '../worker/index.ts'
import { allowed, readBody } from '../worker/guards.ts'
import { assess } from '../worker/assessment.ts'
import { nextFromDb, readSettings, validAction, recordAction, validSettings, saveSettings } from '../worker/store.ts'
import { secondPlaylist, type Lesson } from '../shared/study.ts'
import { assignment } from '../src/course.ts'
import { escape } from '../src/lesson-markup.ts'

const note = 'Übung <A> & "B"\nاكتب خمس جمل'
const finish = (lessonId:string, homework:string|null = note) =>
  ({id:crypto.randomUUID(),lessonId,homework,status:'completed' as const,happenedAt:Date.now()})

test('migration preserves existing progress, settings and owner sessions alongside 30 Germantoon lessons', () => {
  const {sqlite} = fixture(undefined,db => db.exec(`
    UPDATE settings SET cutoff='04:15';
    INSERT INTO sessions VALUES('old',900);
    INSERT INTO progress SELECT id,'existing','completed',5,'2026-12-01' FROM lessons LIMIT 1;
  `))
  assert.equal(sqlite.prepare("SELECT account FROM sessions WHERE token_hash='old'").get()?.account,'owner')
  assert.equal(sqlite.prepare("SELECT cutoff FROM settings WHERE account='owner'").get()?.cutoff,'04:15')
  assert.equal(sqlite.prepare("SELECT action_id FROM progress WHERE account='owner'").get()?.action_id,'existing')
  const rows = sqlite.prepare('SELECT video_id FROM lessons WHERE course_id=? ORDER BY position').all(secondPlaylist)
  assert.equal(new Set(rows.map(r=>r.video_id)).size,30)
  assert.equal(rows[0].video_id,'P9rxs0m1zG0')
  assert.equal(rows[29].video_id,'Q4RcukL4Zg4')
  assert.deepEqual(sqlite.prepare('PRAGMA foreign_key_check').all(),[])
})

test('strict types, day masks, clock bounds, homework length, multilingual plain text and action fields', async () => {
  const {db} = fixture()
  const settings = await readSettings(db)
  for (const cutoff of ['24:00','12:60','1:05',0,null,'10:10 ']) assert.equal(validSettings({...settings,cutoff}),false)
  for (const study_days of [-1,128,3.2,'2']) assert.equal(validSettings({...settings,study_days}),false)
  assert(!validSettings({...settings, first_enabled:1}))
  assert(!validSettings({...settings, extra:0}))
  const action = finish((await nextFromDb(db))!.id)
  assert(validAction(action))
  for (const homework of ['', ' \n ', 'x'.repeat(1001), 'a\u0000', '\u202eabc', false, {}, undefined]) assert(!validAction({...action,homework}))
  assert(!validAction({...action, account:'other'}))
  assert(!validAction({...action, id:'-'.repeat(36)}))
  assert(!validAction({...action,happenedAt:Date.now()+120000}))
  assert(validAction({...action,homework:null}))
  const html = assignment({id:action.lessonId,homework:note} as any)
  assert(html.includes(escape(note)))
  assert(!html.includes(note))
})

test('a pending assignment blocks advancement until its latest version is confirmed, with independent accounts',async()=>{
  const {db,sqlite} = fixture()
  sqlite.exec("INSERT INTO accounts(account) VALUES('friend'); INSERT INTO settings(account) VALUES('friend'); INSERT INTO cutoff_history(account,effective_at,cutoff) VALUES('friend',0,'02:00')")
  const lesson = (await nextFromDb(db))!
  const first = finish(lesson.id)
  assert.equal((await recordAction(db,first)).outcome,'saved')
  const second = finish((await nextFromDb(db))!.id,null)
  assert.equal((await recordAction(db,second)).outcome,'stale')
  assert.equal((await nextFromDb(db,'friend'))!.id,lesson.id)
  const edit = {...first,id:crypto.randomUUID(),status:'edit' as const,replaces:first.id,homework:'Änderung'}
  assert.equal((await recordAction(db,edit,'friend')).outcome,'stale')
  assert.equal((await recordAction(db,edit)).outcome,'saved')
  const confirm = {lessonId:first.lessonId,id:crypto.randomUUID(),happenedAt:Date.now(),status:'confirm' as const,replaces:first.id}
  assert.equal((await recordAction(db,confirm)).outcome,'stale')
  confirm.replaces = edit.id
  assert.equal((await recordAction(db,confirm)).outcome,'saved')
  assert.equal((await recordAction(db,confirm)).outcome,'saved')
  assert.equal((await recordAction(db,second)).outcome,'saved')
  assert.equal((await recordAction(db,first,'friend')).outcome,'saved')
  await saveSettings(db,{...await readSettings(db),cutoff:'05:20'},'friend')
  assert.equal((await readSettings(db)).cutoff,'02:00')
  assert.equal((await readSettings(db,'friend')).cutoff,'05:20')
})

test('assessment requires completion, grades on server and unlocks A1.2 at 80 percent', async()=>{
  const {db,sqlite} = fixture()
  const answers = [1,0,2,1,0,2,1,0,0,0]
  assert.equal(await assess(db,'owner',{answers}),null)
  sqlite.exec("INSERT INTO progress(account,lesson_id,action_id,status,happened_at,study_date) SELECT 'owner',id,id,'completed',5,'2026-12-01' FROM lessons WHERE course_id <> '"+secondPlaylist+"'")
  const next = finish((await nextFromDb(db))!.id,null)
  assert.equal((await recordAction(db,next)).outcome,'stale')
  assert.equal(await assess(db,'owner',{answers:['1']}),null)
  assert.equal((await assess(db,'owner',{answers:Array(10).fill(0)}))?.passed,false)
  assert.equal((await assess(db,'owner',{answers}))?.passed,true)
  assert.equal((await recordAction(db,next)).outcome,'saved')
})

test('request budget counts bytes, handles UTF-8 and expires per account',async t=>{
  const {db} = fixture()
  let now=1000
  t.mock.method(Date,'now',()=>now)
  assert(await allowed(db,'one',60,1))
  assert(!await allowed(db,'one',60,1))
  assert(await allowed(db,'two',60,1))
  now+=60000
  assert(await allowed(db,'one',60,1))
  const request = (body:string)=>new Request('https://study.example/',{method:'POST',body})
  assert.equal(await readBody(request(note)),note)
  assert.equal((await readBody(request('ü'.repeat(4097))) as Response).status,413)
})

test('public sign-in, session scope, owner controls, logout and entry limits with simulated providers', async t=>{
  const {db,sqlite} = fixture()
  const permit = {limit: async()=>({success:true})}
  const env = {DB:db,API_LIMIT:permit,WRITE_LIMIT:permit,READ_LIMIT:permit,LOGIN_LIMIT:permit,
    OWNER_EMAIL:'owner@example.org',GOOGLE_CLIENT_ID:'test',GOOGLE_CLIENT_SECRET:'test',
    PUBLIC_SIGNUP:'1',TURNSTILE_SECRET:'test',TURNSTILE_SITE_KEY:'test'} as any
  const origin='https://study.example'
  const call = (path:string,init:RequestInit={})=>worker.fetch(new Request(origin+'/api/german-study/'+path,init),env)
  let verified=false, redirectVerification=true
  t.mock.method(globalThis,'fetch',async(url:string,init:RequestInit)=>{
    assert.equal(init.redirect,'manual')
    if(url.includes('siteverify') && redirectVerification) return Response.redirect('https://example.org/',307)
    if(url.includes('siteverify')) return Response.json({success:verified,hostname:'study.example'})
    if(url.includes('oauth2.googleapis')) return Response.json({access_token:'test'})
    return Response.json({email_verified:true,email:'learner@example.org',sub:'test-subject'})
  })
  const post={method:'POST',headers:{origin,'Content-Type':'application/x-www-form-urlencoded'},body:'cf-turnstile-response=test'}
  assert.equal((await call('auth/login',post)).status,503)
  redirectVerification=false
  assert.equal((await call('auth/login',post)).status,403)
  verified=true
  const login=await call('auth/login?next='+encodeURIComponent('/?view=reminders&extra=discard'),post)
  const state=new URL(login.headers.get('Location')!).searchParams.get('state')
  const flow=login.headers.get('set-cookie')!.split(';')[0]
  const callback=()=>worker.fetch(new Request(origin+'/api/auth/callback?code=test&state='+state,{headers:{cookie:flow}}),env)
  const success=await callback()
  assert.equal(success.headers.get('Location'),'/?view=reminders')
  const cookie=success.headers.getSetCookie().find(s=>s.startsWith('__Host-study_session='))!.split(';')[0]
  assert.equal((await callback()).headers.get('Location'),'/?signin=retry')
  const result=await call('state',{headers:{cookie}})
  assert.equal(result.status,200)
  const data=await result.json()
  assert(data.account && data.account!=='owner')
  const member=sqlite.prepare('SELECT * FROM accounts WHERE account=?').get(data.account)!
  assert.equal(member.legacy_subject,null)
  assert.match(String(member.subject_hash),/^[\w-]{43}$/)
  assert.equal(Object.hasOwn(member,'email'),false)
  assert(!JSON.stringify(data).includes(String(member.subject_hash)))
  assert.equal(data.lessons.length,63)
  assert.equal(data.admin,undefined)
  const headers={cookie,origin,'X-Study-Account':data.account,'Content-Type':'application/json'}
  assert.equal((await call('admin',{method:'PUT',headers,body:'{}'})).status,403)
  assert.equal((await call('course',{method:'POST',headers})).status,404)
  assert.equal((await call('settings',{method:'PUT',headers:{...headers,'X-Study-Account':'owner'}})).status,409)
  assert.equal((await call('settings',{method:'PUT',headers:{...headers,origin:'https://other.example'}})).status,403)
  assert.equal((await call('settings',{method:'PUT',headers,body:JSON.stringify(data.settings)})).status,200)
  sqlite.prepare('UPDATE accounts SET suspended=1 WHERE account=?').run(data.account)
  assert.equal((await call('state',{headers})).status,401)
  sqlite.prepare('UPDATE accounts SET suspended=0 WHERE account=?').run(data.account)
  assert.equal((await call('auth/logout',{method:'POST',headers})).status,204)
  assert.equal((await call('state',{headers})).status,401)
  env.API_LIMIT={limit: async()=>({success:false})}
  assert.equal((await call('state')).status,429)
})

test('existing learners retain their account when email and raw Google ID are removed', async t=>{
  const {db,sqlite}=fixture(undefined,undefined,s=>s.exec(`
    INSERT INTO accounts(account,subject,email,passed) VALUES('returning','google-user','old@example.org',1);
    INSERT INTO settings(account) VALUES('returning');
    INSERT INTO progress(account,lesson_id,action_id,status,happened_at,study_date)
      SELECT 'returning',id,'existing','completed',5,'2026-12-01' FROM lessons LIMIT 1;
    UPDATE accounts SET subject='old-owner', email='owner@example.org' WHERE account='owner';
  `))
  const permit = {limit: async()=>({success:true})}
  const env = {DB:db,API_LIMIT:permit,READ_LIMIT:permit,LOGIN_LIMIT:permit,
    OWNER_EMAIL:'owner@example.org',GOOGLE_CLIENT_ID:'test',GOOGLE_CLIENT_SECRET:'test',
    PUBLIC_SIGNUP:'1',TURNSTILE_SECRET:'test',TURNSTILE_SITE_KEY:'test'} as any
  const origin='https://study.example'
  const call=(path:string,init:RequestInit={})=>worker.fetch(new Request(origin+'/api/german-study/'+path,init),env)
  let owner=false
  t.mock.method(globalThis,'fetch',async(url:string)=>{
    if(url.includes('siteverify')) return Response.json({success:true,hostname:'study.example'})
    if(url.includes('oauth2.googleapis')) return Response.json({access_token:'test'})
    return Response.json({email_verified:true,email:owner?'owner@example.org':'changed@example.org',
      sub:owner?'old-owner':'google-user'})
  })
  async function signIn() {
    const login=await call('auth/login',{method:'POST',headers:{origin,'Content-Type':'application/x-www-form-urlencoded'},body:'cf-turnstile-response=test'})
    const state=new URL(login.headers.get('Location')!).searchParams.get('state')
    const flow=login.headers.get('set-cookie')!.split(';')[0]
    const result=await worker.fetch(new Request(origin+'/api/auth/callback?code=test&state='+state,{headers:{cookie:flow}}),env)
    const cookie=result.headers.getSetCookie().find(s=>s.startsWith('__Host-study_session='))!.split(';')[0]
    return (await call('state',{headers:{cookie}})).json()
  }
  const learner=await signIn()
  assert.equal(learner.account,'returning')
  assert.equal(learner.passed,true)
  assert.equal(learner.lessons.filter((l:Lesson)=>l.status==='completed').length,1)
  assert.equal((await signIn()).account,'returning')
  owner=true
  const admin=await signIn()
  assert.equal(admin.account,'owner')
  assert.deepEqual(admin.admin.members,[{account:'returning',suspended:0}])
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM accounts WHERE legacy_subject IS NULL AND subject_hash IS NOT NULL').get()?.n,2)
})

test('hourly cleanup converts inactive legacy IDs and expires only obsolete reminder receipts',async()=>{
  const {db,sqlite}=fixture(undefined,undefined,s=>s.exec("UPDATE accounts SET subject='legacy' WHERE account='owner'"))
  const insert=sqlite.prepare("INSERT INTO deliveries(id,kind,due_at,updated_at,status) VALUES(?,'test',?,?,'sent')")
  const now=Date.now()
  insert.run('old',1,1)
  insert.run('recent',now,now)
  const jobs:Promise<unknown>[]=[]
  worker.scheduled({scheduledTime:0} as any,{DB:db} as any,{waitUntil:(job:Promise<unknown>)=>jobs.push(job)} as any)
  await Promise.all(jobs)
  assert.deepEqual(sqlite.prepare('SELECT id FROM deliveries').all().map(row=>row.id),['recent'])
  const row=sqlite.prepare('SELECT legacy_subject,subject_hash FROM accounts').get()!
  assert.equal(row.legacy_subject,null)
  assert.match(String(row.subject_hash),/^[\w-]{43}$/)
})

test('owner can pause registrations and test sends or suspend a member, with sign-in required outside preview', async()=>{
  const {db,sqlite} = fixture()
  const member = crypto.randomUUID()
  sqlite.prepare('INSERT INTO accounts(account) VALUES(?)').run(member)
  sqlite.prepare('INSERT INTO sessions VALUES(?,?,?)').run('example',Date.now()+10000,member)
  const permit = {limit: async()=>({success:true})}
  const env = {DB:db,LOCAL_PREVIEW:'1',API_LIMIT:permit,WRITE_LIMIT:permit,READ_LIMIT:permit,LOGIN_LIMIT:permit} as any
  const origin='http://127.0.0.1:8787'
  const headers={origin,'X-Study-Account':'owner','Content-Type':'application/json'}
  const update = (body:object) => worker.fetch(new Request(origin+'/api/german-study/admin',{method:'PUT',headers,body:JSON.stringify(body)}),env)
  assert.equal((await worker.fetch(new Request('https://study.example/api/german-study/state'),env)).status,401)
  assert.equal((await update({setting:'signup',enabled:false})).status,200)
  assert.equal(sqlite.prepare('SELECT signup FROM controls').get()?.signup,0)
  assert.equal((await update({setting:'tests',enabled:false})).status,200)
  assert.equal((await worker.fetch(new Request(origin+'/api/german-study/push/phone/test',{method:'POST',headers}),env)).status,403)
  assert.equal((await update({setting:'suspended',enabled:true,member})).status,200)
  assert.equal(sqlite.prepare('SELECT suspended FROM accounts WHERE account=?').get(member)?.suspended,1)
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM sessions').get()?.n,0)
  assert.equal((await update({setting:'suspended',enabled:true,member:'owner'})).status,400)
})

test('API enforces input formats, settings budget and cooldown before another write',async()=>{
  const {db} = fixture()
  const permit = {limit:async()=>({success:true})}
  const env={DB:db,LOCAL_PREVIEW:'1',API_LIMIT:permit,WRITE_LIMIT:permit} as any
  const origin='http://localhost:8787'
  const update=(body:string, type='application/json')=>worker.fetch(new Request(origin+'/api/german-study/settings',{
    method:'PUT',headers:{origin,'X-Study-Account':'owner','Content-Type':type},body,
  }),env)
  const settings=await readSettings(db)
  const valid=JSON.stringify(settings)
  assert.equal((await update(valid,'text/plain')).status,415)
  assert.equal((await update(JSON.stringify({...settings,follow_time:'24:01'}))).status,400)
  assert.equal((await update('A'.repeat(8193))).status,413)
  for(let i=0;i<10;i++) assert.equal((await update(valid)).status,200)
  const paused=await update(valid)
  assert.equal(paused.status,429)
  assert.equal(paused.headers.get('Retry-After'),'60')
})
