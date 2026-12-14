import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { completionOn, dueReminders, enabledOn, nextLesson, studyDate } from '../shared/study.ts'
import type { Lesson } from '../shared/study.ts'
import { registerDevice, runReminders, sendTest, validSubscription } from '../worker/push.ts'
import { completedOn, nextFromDb, readSettings, recordAction, saveSettings, validAction, validSettings } from '../worker/store.ts'

import { fixture } from './fixture.ts'

const knock = (lessonId: string, at: number, status: 'completed' | 'skipped' = 'completed') =>
  ({ id: crypto.randomUUID(), lessonId, happenedAt: at, status, ...(status === 'completed' ? { homework: null } : {}) })

test('Thu credit, cutoff boundary, offline retries and cutoff changes', async t => {
  const { db, sqlite } = fixture()
  const actionAt = Date.parse('2026-11-19T23:45:00Z')
  assert.equal(studyDate(actionAt, '02:00'), '2026-11-19')
  assert.equal(studyDate(Date.parse('2026-11-20T00:00:00Z'), '02:00'), '2026-11-20')
  t.mock.method(Date, 'now', () => Date.parse('2026-11-20T06:00:00Z'))
  await saveSettings(db, { ...await readSettings(db), cutoff: '07:00' })
  const lesson = (await nextFromDb(db))!
  const action = knock(lesson.id, actionAt)
  assert.deepEqual(await recordAction(db, action), { outcome: 'saved', date: '2026-11-19' })
  assert.deepEqual(await recordAction(db, action), { outcome: 'saved', date: '2026-11-19' })
  const stale = knock(lesson.id, Date.now())
  assert.deepEqual(await recordAction(db, stale), { outcome: 'stale' })
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM progress').get()?.n, 1)
  assert.notEqual((await nextFromDb(db))?.id, lesson.id)
  assert.equal(enabledOn((await readSettings(db)).study_days, '2026-11-20'), false)
})

test('undo reopens a credited lesson and stale actions cannot bring back the old progress', async () => {
  const { db, sqlite } = fixture()
  const next = (await nextFromDb(db))!
  const firstDateTime = Date.parse('2026-11-22T18:00:00Z')
  const nextDay = firstDateTime + 86_400_000
  const marked = knock(next.id, firstDateTime)
  await recordAction(db, marked)
  const second = (await nextFromDb(db))!
  const skipped = knock(second.id, firstDateTime + 1000, 'skipped')
  await recordAction(db, skipped)
  const undo = { id: crypto.randomUUID(), lessonId: next.id, status: 'undo' as const, replaces: marked.id, happenedAt: nextDay }
  assert.equal(validAction(undo), true)
  assert.deepEqual(await recordAction(db, { ...undo, replaces: skipped.id }), { outcome: 'stale' })
  assert.deepEqual(await recordAction(db, undo), { outcome: 'saved' })
  assert.equal((await nextFromDb(db))?.id, next.id)
  assert.equal(await completedOn(db, '2026-11-22').first(), null)
  assert.deepEqual(await recordAction(db, { ...marked, happenedAt: nextDay + 1 }), { outcome: 'stale' })
  assert.deepEqual(await recordAction(db, knock(next.id, firstDateTime + 1)), { outcome: 'stale' })
  assert.deepEqual(await recordAction(db, undo), { outcome: 'saved' })

  const redo = knock(next.id, nextDay + 1000)
  assert.deepEqual(await recordAction(db, redo), { outcome: 'saved', date: '2026-11-23' })
  await recordAction(db, undo)
  assert.equal(sqlite.prepare('SELECT action_id FROM progress WHERE lesson_id = ?').get(next.id)?.action_id, redo.id)
  await recordAction(db, { ...undo, id: crypto.randomUUID(), lessonId: second.id, replaces: skipped.id })
  assert.equal((await nextFromDb(db))?.id, second.id)
})

test('two weeks away, optional work, extra work, skips and A1.2 preserve course order', async t => {
  const { db, sqlite } = fixture()
  const settings = { ...await readSettings(db), study_days: 1 << 1 }
  await saveSettings(db, settings)
  const sunday = Date.parse('2026-11-08T17:30:00Z')
  const first = (await nextFromDb(db))!
  t.mock.method(Date, 'now', () => sunday + 14 * 86_400_000)
  assert.equal(enabledOn(settings.study_days, studyDate(Date.now(), settings.cutoff)), false)
  assert.equal((await nextFromDb(db))?.id, first.id)
  assert.equal(enabledOn(settings.study_days, studyDate(Date.now() + 86_400_000, settings.cutoff)), true)
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM progress').get()?.n, 0)
  await recordAction(db, knock(first.id, sunday, 'skipped'))
  const second = (await nextFromDb(db))!
  await recordAction(db, knock(second.id, sunday, 'skipped'))
  const third = (await nextFromDb(db))!
  await recordAction(db, knock(third.id, sunday))
  const extra = (await nextFromDb(db))!
  await recordAction(db, knock(extra.id, sunday + 60_000))
  const before = await nextFromDb(db)
  sqlite.exec(readFileSync(new URL('../migrations/0006_germantoon.sql', import.meta.url), 'utf8'))
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM lessons').get()?.n, 63)
  assert.deepEqual(await nextFromDb(db), before)
  const lessons = sqlite.prepare(`SELECT l.*, p.status, p.study_date, p.happened_at FROM lessons l
    LEFT JOIN progress p ON p.lesson_id = l.id ORDER BY l.course_id DESC, l.position`).all() as unknown as Lesson[]
  assert.equal(completionOn(lessons, '2026-11-08')?.id, extra.id)
  assert.equal(completionOn(lessons, '2026-11-09'), undefined)
  assert.equal(nextLesson(lessons)?.id, before?.id)
  assert.equal(lessons.filter(lesson => lesson.status === 'skipped').length, 2)
})

test('one weekly schedule governs both notifications across Cairo DST', async () => {
  const { db } = fixture()
  const settings = {
    ...await readSettings(db), study_days: (1 << 1) | (1 << 3),
  }
  const at = (iso: string) => dueReminders(settings, Date.parse(iso)).map(slot => slot.id)
  assert.deepEqual(at('2026-11-22T17:30:00Z'), [])
  assert.deepEqual(at('2026-11-22T20:30:00Z'), [])
  assert.deepEqual(at('2026-11-23T20:30:00Z'), ['2026-11-23:follow'])
  assert.deepEqual(at('2026-11-25T17:30:00Z'), ['2026-11-25:first'])
  assert.deepEqual(at('2026-11-27T17:30:00Z'), [])
  assert.deepEqual(at('2026-11-23T17:35:00Z'), [])
  assert.deepEqual(at('2026-07-06T16:30:00Z'), ['2026-07-06:first'])
  assert.deepEqual(at('2026-07-06T17:30:00Z'), [])
  const gap = { ...settings, study_days: 1 << 4, first_time: '00:30', follow_enabled:false }
  assert.equal(dueReminders(gap, Date.parse('2026-04-23T22:00:00Z'))[0]?.id, '2026-04-23:first')
})

test('adding Friday schedules both alerts and allows disabling either follow-up or all reminders', async () => {
  const { db } = fixture()
  const defaults = await readSettings(db)
  const friday = 1 << 5
  const fridayDate = '2026-11-27'
  const first = Date.parse('2026-11-27T17:30:00Z')
  assert.equal(enabledOn(defaults.study_days, fridayDate), false)
  assert.equal(dueReminders(defaults, first).length, 0)
  const both = { ...defaults, study_days: defaults.study_days | friday }
  assert(validSettings(both))
  assert(!validSettings({...both,reminder_days:1}))
  assert.equal(dueReminders(both, first)[0]?.kind, 'first')
  assert.equal(dueReminders({...both,first_enabled:false}, first).length, 0)
  assert.equal(dueReminders({...both,follow_enabled:false}, first+3*3600000).length, 0)
  await saveSettings(db, both)
  assert.deepEqual(await readSettings(db), both)
})

test('local times, DST repeats, midnight follow-ups and invalid zones', async () => {
  const { db } = fixture()
  const settings = { ...await readSettings(db), time_zone:'America/New_York', study_days:1 << 6, follow_time:'01:30' }
  assert(validSettings(settings))
  for (const time_zone of ['Moon/Base', '', null, 2, '+03:00']) assert(!validSettings({...settings,time_zone}))
  assert(!validSettings({...settings, first_enabled:false}))
  assert(!validSettings({...settings, follow_time:'19:30'}))
  assert(!validSettings({...settings, follow_time:'02:00'}))
  assert(!validSettings({...settings, follow_time:'18:00'}))
  for (const hour of ['05','06']) {
    const instant = Date.parse(`2026-11-01T${hour}:30Z`)
    assert.equal(dueReminders(settings, instant)[0]?.id, '2026-10-31:follow')
    assert.equal(studyDate(instant, settings.cutoff, settings.time_zone), '2026-10-31')
  }
  assert.equal(dueReminders({...settings,time_zone:'Asia/Kathmandu'},Date.parse('2026-10-31T13:45Z'))[0]?.id,'2026-10-31:first')
})

test('a change of zone preserves earlier offline work and moves future credit', async t => {
  const {db,sqlite} = fixture()
  const change = Date.parse('2026-11-18T21:00Z')
  t.mock.method(Date,'now',()=>change)
  const settings = {...await readSettings(db), time_zone:'Asia/Tokyo'}
  await saveSettings(db,settings)
  assert.deepEqual(await readSettings(db),settings)
  assert.equal(sqlite.prepare('SELECT setup_complete FROM settings').get()?.setup_complete,1)
  for (const [instant,date] of [[change-1,'2026-11-18'],[change,'2026-11-19']] as const) {
    const lesson = (await nextFromDb(db))!
    assert.deepEqual(await recordAction(db,knock(lesson.id,instant)),{outcome:'saved',date})
  }
})

test('merging legacy days never silently adds push alerts', async () => {
  const {db} = fixture(undefined,undefined,s => s.exec('UPDATE settings SET study_days=127, reminder_days=1'))
  const settings = await readSettings(db)
  assert.equal(settings.study_days,127)
  assert.equal(settings.first_enabled,false)
  assert.equal(settings.follow_enabled,false)
  assert.equal(settings.time_zone,'Africa/Cairo')
})

test('desktop migration preserves phone registration and occurrence identity', () => {
  const endpoint = 'https://fcm.googleapis.com/fcm/send/migration-test'
  const { sqlite } = fixture(legacy => {
    legacy.prepare('INSERT INTO push_destination VALUES (1, ?, ?, ?)').run(endpoint, JSON.stringify({endpoint,keys:{auth:'example',p256dh:'example'}}), 10)
    legacy.exec(`INSERT INTO deliveries
      SELECT '2026-11-22:first', '2026-11-22', 'first', id, 10, 10, 'sent' FROM lessons LIMIT 1`)
  })
  const phone = sqlite.prepare('SELECT * FROM push_destinations').get()
  assert.equal(phone?.device, 'phone')
  assert.equal(phone?.endpoint, endpoint)
  assert.equal(phone?.registered_at, undefined)
  assert.deepEqual(JSON.parse(String(phone?.push_keys)),{auth:'example',p256dh:'example'})
  const delivery = sqlite.prepare('SELECT id, device, status FROM deliveries').get()
  assert.equal(delivery?.id, '2026-11-22:first')
  assert.equal(delivery?.device, 'phone')
  assert.equal(delivery?.status, 'sent')
})

test('phone and desktop sends are separate and both honor synced completion', async t => {
  const { db, sqlite } = fixture()
  const keys = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
  const vapid = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const b64 = (value: ArrayBuffer | Uint8Array) => Buffer.from(new Uint8Array(value)).toString('base64url')
  const env = {
    DB: db, VAPID_PUBLIC_KEY: b64(await crypto.subtle.exportKey('raw', vapid.publicKey)),
    VAPID_PRIVATE_KEY: (await crypto.subtle.exportKey('jwk', vapid.privateKey)).d!,
    VAPID_SUBJECT: 'mailto:owner@example.com',
  }
  const phone = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/local-test', expirationTime: null,
    keys: { p256dh: b64(await crypto.subtle.exportKey('raw', keys.publicKey)), auth: b64(crypto.getRandomValues(new Uint8Array(16))) },
  }
  const desktop = { ...phone, endpoint: 'https://wns2-demo.notify.windows.com/?token=desktop-test' }
  assert.equal(validSubscription(phone), true)
  assert.equal(validSubscription(desktop), true)
  assert.equal(validSubscription({ ...desktop, endpoint: 'https://wns2-demo.notify.windows.com.example.com/?token=desktop-test' }), false)
  await registerDevice(env, 'phone', phone)
  await registerDevice(env, 'desktop', desktop)
  let now = Date.parse('2026-11-22T17:30:00Z')
  t.mock.method(Date, 'now', () => now)
  const topics: string[] = []
  let desktopStatus = 201
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.ok(url === phone.endpoint || url === desktop.endpoint)
    assert.equal(init.redirect, 'manual')
    const headers = new Headers(init.headers)
    assert.equal(headers.get('content-encoding'), 'aes128gcm')
    assert.match(headers.get('authorization')!, /^vapid /)
    assert.ok(Number(headers.get('ttl')) > 0 && Number(headers.get('ttl')) <= 300)
    const topic = headers.get('topic')!
    assert.equal(topic.includes('desktop'), url === desktop.endpoint)
    topics.push(topic)
    return new Response(null, { status: url === desktop.endpoint ? desktopStatus : 201 })
  })
  await Promise.all([runReminders(env), runReminders(env)])
  now = Date.parse('2026-11-22T20:30:00Z')
  await runReminders(env)
  assert.deepEqual([...topics].sort(), [
    '2026-11-22-first', '2026-11-22-first-desktop', '2026-11-22-follow', '2026-11-22-follow-desktop',
  ])
  now = Date.parse('2026-11-23T17:30:00Z')
  await runReminders(env)
  const lesson = (await nextFromDb(db))!
  await recordAction(db, knock(lesson.id, now + 1))
  now = Date.parse('2026-11-23T20:30:00Z')
  await runReminders(env)
  assert.equal(topics.length, 6)
  assert.equal((await sendTest(env, 'desktop')).code, 200)
  assert.equal((await sendTest(env, 'phone')).code, 200)
  assert.equal((await sendTest(env, 'desktop')).code, 429)
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM deliveries WHERE status = 'sent'").get()?.n, 8)
  desktopStatus = 429
  now = Date.parse('2026-11-28T17:30:00Z')
  await runReminders(env)
  await runReminders(env)
  assert.equal(topics.length, 10)
  desktopStatus = 201
  now += 60_000
  await runReminders(env)
  assert.equal(topics.filter(topic => topic === '2026-11-28-first').length, 1)
  assert.equal(topics.filter(topic => topic === '2026-11-28-first-desktop').length, 2)
  desktopStatus = 410
  assert.equal((await sendTest(env, 'desktop')).code, 502)
  assert.equal(sqlite.prepare('SELECT device FROM push_destinations').get()?.device, 'phone')
  assert.equal((await sendTest(env, 'desktop')).code, 409)
  sqlite.exec('UPDATE lessons SET available = 0')
  now = Date.parse('2026-11-28T20:30:00Z')
  await runReminders(env)
  assert.equal(topics.length, 12)
})
