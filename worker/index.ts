import type { Delivery, Lesson, PushDevice, StudyState } from '../shared/study.ts'
import { apiBase, callbackPath } from '../shared/api.ts'
import { authConfigured, finishSignIn, migrateSubjects, sessionAccount, publicMode, signIn, signOut } from './auth.ts'
import type { AuthEnv } from './auth.ts'
import { registerDevice, runReminders, sendTest, validSubscription, pushConfigured } from './push.ts'
import type { PushEnv } from './push.ts'
import { allowed, limited, readBody } from './guards.ts'
import { assess } from './assessment.ts'
import { readSettings, recordAction, saveSettings, exact, validAction, validSettings } from './store.ts'

interface Env extends AuthEnv, PushEnv {
  ASSETS: Fetcher
  LOCAL_PREVIEW?: string
  API_LIMIT: RateLimit
  LOGIN_LIMIT: RateLimit
  READ_LIMIT: RateLimit
  WRITE_LIMIT: RateLimit
}

const json = (value: unknown, status = 200) => Response.json(value, {
  status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
})
const error = (message: string, status: number) => json({ message }, status)

async function snapshot(env: Env, preview: boolean, account: string): Promise<StudyState> {
  const [settings, [courses, lessons, destinations, deliveries]] = await Promise.all([
    readSettings(env.DB,account),
    env.DB.batch([
      env.DB.prepare('SELECT id, label FROM courses ORDER BY position'),
      env.DB.prepare(`SELECT l.*, p.status, p.study_date, p.happened_at, p.action_id,p.homework,p.confirmed,p.revision,
        (SELECT MAX(undone_at) FROM progress_undos WHERE account = ? AND lesson_id = l.id) AS undone_at FROM lessons l
        JOIN courses c ON c.id = l.course_id LEFT JOIN progress p ON p.lesson_id = l.id AND p.account = ?
        ORDER BY c.position, l.position, l.id`).bind(account,account),
      env.DB.prepare('SELECT device FROM push_destinations WHERE account = ?').bind(account),
      env.DB.prepare('SELECT device, kind, status, updated_at FROM deliveries WHERE account = ? ORDER BY updated_at DESC LIMIT 6').bind(account),
    ]),
  ])
  const flags = await env.DB.prepare('SELECT passed, setup_complete FROM accounts JOIN settings USING(account) WHERE account=?')
    .bind(account).first<{passed:number;setup_complete:number}>()
  const admin = account === 'owner' ? {
    ...(await env.DB.prepare('SELECT signup,tests FROM controls').first<{signup:number;tests:number}>())!,
    members: (await env.DB.prepare("SELECT account,suspended FROM accounts WHERE account <> 'owner' ORDER BY rowid DESC LIMIT 100").all<{account:string;suspended:number}>()).results,
  } : undefined
  return {
    settings, courses: courses.results as StudyState['courses'], lessons: lessons.results as Lesson[],
    destinations: (destinations.results as { device: PushDevice }[]).map(row => row.device),
    deliveries: deliveries.results as Delivery[],
    vapidKey: pushConfigured(env) ? env.VAPID_PUBLIC_KEY! : null,
    account, passed: Boolean(flags?.passed), setupComplete: Boolean(flags?.setup_complete), admin, preview,
  }
}

async function api(request: Request, env: Env, url: URL) {
  const preview = env.LOCAL_PREVIEW === '1' && ['127.0.0.1','localhost','[::1]'].includes(url.hostname)
  const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown'
  if (!(await env.API_LIMIT.limit({key:ip})).success) return limited(10)
  if (url.search.length > 4096) return error('Request URL too long.',414)
  if (Number(request.headers.get('Content-Length')) > 8192) return error('Request too large.',413)
  const path = url.pathname === callbackPath ? callbackPath : '/api/' + url.pathname.slice(apiBase.length)
  const route = request.method + ' ' + path
  if (request.method !== 'GET' && request.headers.get('Origin') !== url.origin) return error('Open the tracker to make this change.',403)
  if (['GET /api/auth/login','POST /api/auth/login','GET /api/auth/callback'].includes(route)) {
    if (!(await env.LOGIN_LIMIT.limit({key:ip+url.pathname})).success) return limited(60)
    return url.pathname.endsWith('/callback') ? finishSignIn(request,env) : signIn(request,env)
  }
  const push = path.match(/^\/api\/push\/(phone|desktop)(\/test)?$/)
  if (!['GET /api/session','GET /api/state','POST /api/auth/logout','POST /api/progress','PUT /api/settings','POST /api/assessment','PUT /api/admin'].includes(route)
    && !(push && (push[2] ? request.method === 'POST' : ['PUT','DELETE'].includes(request.method)))) return error('Unknown request.',404)
  if (request.body && (push?.[2] || request.method === 'DELETE' || route === 'POST /api/auth/logout')) {
    const extra = await readBody(request)
    if (extra instanceof Response) return extra
    if (extra !== '') return error('Unexpected body.',400)
  }
  const account = preview ? 'owner' : await sessionAccount(request,env)
  if (!account) return json({ message:'Sign in to open your tracker.', signInConfigured:authConfigured(env),
    siteKey:publicMode(env) ? env.TURNSTILE_SITE_KEY : undefined },401)
  if (route === 'GET /api/session') return json({account})
  if (route === 'GET /api/state') {
    if (!(await env.READ_LIMIT.limit({key:account})).success) return limited(60)
    return json(await snapshot(env,preview,account))
  }
  if (request.headers.get('X-Study-Account') !== account) return error('Account changed. Reload the tracker.',409)
  if (route === 'POST /api/auth/logout') return signOut(request,env)
  if (!(await env.WRITE_LIMIT.limit({key:account})).success) return limited(60)
  const device = push?.[1] as PushDevice
  if (push?.[2]) {
    if (!await env.DB.prepare('SELECT tests FROM controls').first<number>('tests')) return error('Test reminders are paused.',403)
    if (!await allowed(env.DB,'push:'+account,600,3)) return limited(600)
    const test = await sendTest(env,device,account)
    return json({message:test.message},test.code)
  }
  if (push && request.method === 'DELETE') {
    await env.DB.prepare('DELETE FROM push_destinations WHERE account=? AND device=?').bind(account,device).run()
    return json({message:'Reminders disconnected.'})
  }
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return error('Expected JSON.',415)
  const raw = await readBody(request)
  if (raw instanceof Response) return raw
  let body: unknown
  try { body = JSON.parse(raw) } catch { return error('Invalid JSON.',400) }
  if (route === 'POST /api/progress') {
    if (!validAction(body)) return error('Invalid lesson or homework.',400)
    return json(await recordAction(env.DB,body,account))
  }
  if (route === 'PUT /api/settings') {
    if (!validSettings(body)) return error('Check the days and times in your schedule.',400)
    if (!await allowed(env.DB,'schedule:'+account,60,10)) return limited(60)
    await saveSettings(env.DB,body,account)
    return json({message:'Schedule saved.'})
  }
  if (route === 'POST /api/assessment') {
    if (!await allowed(env.DB,'quiz:'+account,600,5)) return limited(600)
    const result = await assess(env.DB,account,body)
    return result ? json(result) : error('Complete A1.1 and answer every question first.',400)
  }
  if (route === 'PUT /api/admin') {
    if (account !== 'owner') return error('Owner only.',403)
    const input = body as {setting:string;enabled:boolean;member?:string}
    if (!input || typeof input.enabled !== 'boolean') return error('Invalid setting.',400)
    if (input.setting === 'suspended' && exact(input,['setting','enabled','member']) && typeof input.member === 'string'
      && /^[a-f0-9-]{36}$/.test(input.member)) {
      await env.DB.batch([
        env.DB.prepare("UPDATE accounts SET suspended=? WHERE account=? AND account <> 'owner'").bind(Number(input.enabled),input.member),
        env.DB.prepare('DELETE FROM sessions WHERE account=?').bind(input.member),
      ])
    } else if (exact(input,['setting','enabled']) && (input.setting === 'tests' || input.setting === 'signup')) {
      await env.DB.prepare(input.setting === 'tests' ? 'UPDATE controls SET tests=?' : 'UPDATE controls SET signup=?').bind(Number(input.enabled)).run()
    } else return error('Invalid setting.',400)
    return json({message:'Access settings saved.'})
  }
  if (push && request.method === 'PUT') {
    if (!pushConfigured(env)) return error('Reminders are unavailable.',503)
    if (!validSubscription(body)) return error('Invalid subscription.',400)
    await registerDevice(env,device,body,account)
    return json({message:'Reminders enabled.'})
  }
  return error('Unknown request.',404)
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request)
    if (url.pathname !== callbackPath && (!url.pathname.startsWith(apiBase) || url.pathname === apiBase+'auth/callback')) {
      return error('Reload the tracker for the current version.',404)
    }
    try {
      return await api(request, env, url)
    } catch (cause) {
      // Upstream URLs may include credentials. Report the context without logging the exception.
      console.error('Tracker request failed', cause instanceof Error ? cause.name : 'Error')
      return error('The tracker could not finish this request. Try again shortly.', 503)
    }
  },
  scheduled(_event, env, ctx) {
    ctx.waitUntil(runReminders(env))
    if (new Date(_event.scheduledTime).getUTCMinutes() !== 0) return
    ctx.waitUntil(migrateSubjects(env.DB))
    ctx.waitUntil(env.DB.batch([
      env.DB.prepare('DELETE FROM deliveries WHERE updated_at < ?').bind(Date.now() - 7 * 86400000),
      env.DB.prepare('DELETE FROM limits WHERE expires <= ?').bind(Date.now()),
      env.DB.prepare('DELETE FROM login_challenges WHERE expires <= ?').bind(Date.now()),
      env.DB.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(Date.now()),
    ]))
  },
} satisfies ExportedHandler<Env>
