import { buildPushPayload } from '@block65/webcrypto-web-push'
import type { PushSubscription } from '@block65/webcrypto-web-push'
import { clockLabel, dueReminders, freshness, studyDate, zoneLabel } from '../shared/study.ts'
import type { Lesson, Occurrence, PushDevice, Settings } from '../shared/study.ts'
import { exact, completedOn, nextFromDb, nextLessonSql, readSettings } from './store.ts'

export interface PushEnv {
  DB: D1Database
  VAPID_PUBLIC_KEY?: string
  VAPID_PRIVATE_KEY?: string
  VAPID_SUBJECT?: string
}

interface Destination { device: PushDevice; endpoint: string; push_keys: string }

export function pushConfigured(env: PushEnv) {
  return Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY && env.VAPID_SUBJECT)
}

export function validSubscription(value: unknown): value is PushSubscription {
  if (!value || typeof value !== 'object') return false
  const { endpoint, keys } = value as PushSubscription
  if (typeof endpoint !== 'string' || endpoint.length > 4096 || typeof keys?.p256dh !== 'string'
    || !/^[\w-]{87}$/.test(keys.p256dh) || typeof keys.auth !== 'string' || !/^[\w-]{22}$/.test(keys.auth)) return false
  const sub = value as {expirationTime?: number | null}
  if (!exact(keys, ['auth','p256dh']) || !(exact(value,['endpoint','keys']) || exact(value,['endpoint','keys','expirationTime']))
    || (sub.expirationTime != null && !Number.isSafeInteger(sub.expirationTime))) return false
  const url = URL.parse(endpoint)
  if (!url || url.href !== endpoint || url.protocol !== 'https:' || url.port || url.username || url.password || url.hash) return false
  return (url.hostname === 'fcm.googleapis.com' && /^\/(?:fcm\/send|wp)\/[\w:%.-]+$/.test(url.pathname) && !url.search)
    || (url.hostname.endsWith('.notify.windows.com') && (url.pathname !== '/' || Boolean(url.search)))
}

export async function registerDevice(env: PushEnv, device: PushDevice, subscription: PushSubscription, account = 'owner') {
  await env.DB.prepare(`INSERT INTO push_destinations (account,device,endpoint,push_keys) VALUES (?, ?, ?, ?)
    ON CONFLICT(account,device) DO UPDATE SET endpoint = excluded.endpoint, push_keys = excluded.push_keys`)
    .bind(account, device, subscription.endpoint, JSON.stringify(subscription.keys)).run()
}

type PushSlot = Pick<Occurrence, 'id' | 'date' | 'dueAt'> & { kind: Occurrence['kind'] | 'test' }
type PushLesson = Pick<Lesson, 'id' | 'title'>

function message(slot: PushSlot, lesson: PushLesson, settings: Settings) {
  const url = `/?${new URLSearchParams({ lesson: lesson.id, day: slot.date })}`
  let title = 'German study reminder'
  let body = lesson.title
  if (slot.kind === 'test') title = 'Test reminder · German study'
  if (slot.kind === 'first') {
    title = 'German before bed'
    if (settings.cutoff !== '00:00') body += ` • By ${clockLabel(settings.cutoff)} ${zoneLabel(settings.time_zone)}`
  }
  if (slot.kind === 'follow') title = 'Did you finish your German lesson?'
  return { id: slot.id, title, body, url, lessonId: lesson.id, kind: slot.kind, expiresAt: slot.dueAt + freshness }
}

async function send(env: PushEnv, settings: Settings, slot: PushSlot, lesson: PushLesson, target: Destination, account: string) {
  let status: 'sent' | 'retry' | 'failed' | 'expired' = 'failed'
  try {
    const subscription: unknown = {endpoint: target.endpoint, keys: JSON.parse(target.push_keys)}
    if (!validSubscription(subscription)) throw new Error('Invalid target')
    const data = JSON.stringify({ ...message(slot, lesson, settings), account })
    const ttl = Math.floor((slot.dueAt + freshness - Date.now()) / 1000)
    if (ttl <= 0) {
      status = 'expired'
    } else {
      const topic = slot.id.replace(/[^\w-]/g, '-').slice(-32)
      const payload = await buildPushPayload({ data, options: { ttl, urgency: 'high', topic } }, subscription, {
        subject: env.VAPID_SUBJECT!, publicKey: env.VAPID_PUBLIC_KEY!, privateKey: env.VAPID_PRIVATE_KEY!,
      })
      // Workers only support manual and follow. A redirect must never forward a push to another URL.
      const response = await fetch(target.endpoint, { ...payload, signal: AbortSignal.timeout(15_000), redirect: 'manual' })
      if (response.ok) {
        status = 'sent'
      } else if (response.status === 429 || [502, 503, 504].includes(response.status)) {
        status = 'retry'
      }
      if (response.status === 404 || response.status === 410) {
        await env.DB.prepare('DELETE FROM push_destinations WHERE account = ? AND device = ? AND endpoint = ?')
          .bind(account, target.device, target.endpoint).run()
      }
      if (!response.ok) console.warn('Reminder push rejected', target.device, slot.kind, response.status)
      await response.body?.cancel()
    }
  } catch (cause) {
    // A timeout leaves acceptance unknown. Replaying it could alert twice.
    console.warn('Reminder push failed before confirmation', target.device, slot.kind, cause instanceof Error ? cause.name : 'Error')
  }
  await env.DB.prepare('UPDATE deliveries SET status = ?, updated_at = ? WHERE id = ? AND account = ?')
    .bind(status, Date.now(), slot.id, account).run()
  return status
}

export async function runReminders(env: PushEnv, now = Date.now()) {
  if (!pushConfigured(env)) return
  const {results} = await env.DB.prepare(`SELECT s.*, d.device, d.endpoint, d.push_keys
    FROM push_destinations d JOIN accounts a USING(account) JOIN settings s USING(account)
    WHERE a.suspended = 0 ORDER BY s.account`).all<Settings & Destination & {account:string}>()
  if (!results.length) return
  await env.DB.prepare(`UPDATE deliveries SET status = 'expired', updated_at = ?
    WHERE status IN ('sending', 'retry') AND due_at <= ?`).bind(now, now - freshness).run()
  const groups = new Map<string,typeof results>()
  for (const row of results) {
    const targets = groups.get(row.account) ?? []
    targets.push(row)
    groups.set(row.account,targets)
  }
  for (const [account,targets] of groups) {
    await remindAccount(env,now,account,targets[0],targets)
  }
}

async function remindAccount(env: PushEnv, now: number, account: string, settings: Settings, targets: Destination[]) {
  for (const occurrence of dueReminders(settings, now)) {
    const lesson = await nextFromDb(env.DB, account)
    if (!lesson) break
    const homework = await env.DB.prepare('SELECT 1 FROM progress WHERE account = ? AND homework IS NOT NULL AND confirmed = 0 LIMIT 1')
      .bind(account).first()
    if (homework) lesson.title = 'Check your homework before the next lesson.'
    for (const target of targets) {
      // Retain existing phone occurrence IDs so a deployment cannot resend one.
      const slot = { ...occurrence, id: `${account === 'owner' ? '' : account + ':'}${occurrence.id}${target.device === 'phone' ? '' : ':desktop'}` }
      const claim = await env.DB.prepare(`INSERT INTO deliveries (id, kind, due_at, updated_at, status, device, account)
        SELECT ?, ?, ?, ?, 'sending', ?, ?
        WHERE NOT EXISTS (SELECT 1 FROM progress WHERE account = ? AND study_date = ? AND status = 'completed')
          AND ? = (SELECT id FROM (${nextLessonSql}))
          AND EXISTS (SELECT 1 FROM push_destinations WHERE account = ? AND device = ? AND endpoint = ?)
        ON CONFLICT(id) DO UPDATE SET attempts = attempts + 1, updated_at = excluded.updated_at, status = 'sending'
        WHERE deliveries.account = excluded.account AND deliveries.attempts < 4 AND deliveries.status = 'retry' AND deliveries.updated_at < excluded.updated_at - 30_000`)
        .bind(slot.id, slot.kind, slot.dueAt, now, target.device, account,
          account, slot.date, lesson.id, account, account, target.device, target.endpoint).run()
      if (!claim.meta.changes) continue
      if (await completedOn(env.DB, slot.date, account).first()) {
        await env.DB.prepare("UPDATE deliveries SET status = 'expired', updated_at = ? WHERE id = ? AND account = ?").bind(now, slot.id, account).run()
        break
      }
      await send(env, settings, slot, lesson, target, account)
    }
  }
}

export async function sendTest(env: PushEnv, device: PushDevice, account = 'owner') {
  const now = Date.now()
  if (!pushConfigured(env)) return { code: 503, message: 'Reminders need to be configured on the host.' }
  const [target, settings, lesson] = await Promise.all([
    env.DB.prepare('SELECT device, endpoint, push_keys FROM push_destinations WHERE account = ? AND device = ?').bind(account,device).first<Destination>(),
    readSettings(env.DB, account),
    nextFromDb(env.DB, account),
  ])
  if (!target) return { code: 409, message: `Enable reminders on your ${device} first.` }
  if (!lesson) return { code: 409, message: 'Add a lesson to send a test reminder.' }
  const date = studyDate(now, settings.cutoff, settings.time_zone)
  const id = `${account}-test-${device}-${Math.floor(now / 10_000)}`
  const slot = { kind: 'test', id, date, dueAt: now } as const
  const claim = await env.DB.prepare(`INSERT INTO deliveries (id, kind, due_at, updated_at, status, device, account)
    VALUES (?, 'test', ?, ?, 'sending', ?, ?)
    ON CONFLICT(id) DO NOTHING`).bind(
    slot.id, now, now, device, account,
  ).run()
  if (!claim.meta.changes) return { code: 429, message: 'Wait a few seconds before sending another test.' }
  const status = await send(env, settings, slot, lesson, target, account)
  return status === 'sent'
    ? { code: 200, message: `The push service accepted the test. Check your ${device} for the notification.` }
    : { code: 502, message: `The push service did not accept the test. Check ${device} registration and try again.` }
}
