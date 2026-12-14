import { allowed, fail, limited, readBody } from './guards.ts'
import { callbackPath } from '../shared/api.ts'
export interface AuthEnv {
  DB: D1Database
  GOOGLE_CLIENT_ID?: string
  GOOGLE_CLIENT_SECRET?: string
  OWNER_EMAIL?: string
  PUBLIC_SIGNUP?: string
  TURNSTILE_SECRET?: string
  TURNSTILE_SITE_KEY?: string
}

const flowCookie = '__Host-study_oauth'
const sessionCookie = '__Host-study_session'
const sessionAge = 60 * 60 * 24 * 60

function cookie(request: Request, name: string) {
  return (request.headers.get('Cookie') ?? '').split('; ')
    .find(part => part.startsWith(`${name}=`))?.slice(name.length + 1)
}

const setCookie = (name: string, value: string, age: number) =>
  `${name}=${value}; Max-Age=${age}; Path=/; Secure; HttpOnly; SameSite=Lax`

function base64url(bytes: ArrayBuffer | Uint8Array) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)))
const hash = async (value: string) => base64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))

async function identitySalt(db: D1Database) {
  const salt = await db.prepare('SELECT identity_salt FROM controls WHERE id=1').first<string>('identity_salt')
  if (!salt) throw new Error('Missing identity salt')
  return salt
}

// Older local previews used Google's original identifier. Convert inactive
// accounts too, in small batches, without changing their progress or access.
export async function migrateSubjects(db: D1Database) {
  const {results} = await db.prepare('SELECT account,legacy_subject FROM accounts WHERE legacy_subject IS NOT NULL LIMIT 20')
    .all<{account:string;legacy_subject:string}>()
  if (!results.length) return
  const salt = await identitySalt(db)
  await db.batch(await Promise.all(results.map(async row =>
    db.prepare('UPDATE accounts SET subject_hash=?, legacy_subject=NULL WHERE account=? AND legacy_subject IS NOT NULL')
      .bind(await hash(salt + ':google:' + row.legacy_subject), row.account))))
}

const returnPath = (raw: string | null) => {
  if (!raw?.startsWith('/?') || raw.length > 400) return '/'
  const source = new URLSearchParams(raw.slice(2))
  const safe = new URLSearchParams()
  for (const [field,pattern] of Object.entries({
    view: /^(today|progress|settings|reminders)$/, lesson: /^[\w-]{10,100}:[\w-]{11}$/, day: /^\d{4}-\d{2}-\d{2}$/,
  })) {
    const value = source.get(field)
    if (value && pattern.test(value)) safe.set(field, value)
  }
  return safe.toString() ? '/?' + safe.toString() : '/'
}

export function authConfigured(env: AuthEnv) {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.OWNER_EMAIL)
}

export async function sessionAccount(request: Request, env: AuthEnv) {
  if (!authConfigured(env)) return null
  const token = cookie(request, sessionCookie)
  if (!token || !/^[a-z0-9_-]{43}$/i.test(token)) return null
  return env.DB.prepare(`SELECT account FROM sessions JOIN accounts USING(account)
    WHERE token_hash = ? AND expires_at > ? AND suspended = 0 AND (account='owner' OR ?=1)`)
    .bind(await hash(token), Date.now(),Number(publicMode(env))).first<string>('account')
}

export const publicMode = (env: AuthEnv) => env.PUBLIC_SIGNUP === '1' && !!env.TURNSTILE_SECRET && !!env.TURNSTILE_SITE_KEY

export async function signIn(request: Request, env: AuthEnv) {
  if (!authConfigured(env)) return new Response('Google sign-in has not been configured.', { status: 503 })
  const url = new URL(request.url)
  const state = random()
  if (publicMode(env)) {
    if (request.method !== 'POST' || request.headers.get('Origin') !== url.origin ||
        request.headers.get('Content-Type')?.split(';')[0] !== 'application/x-www-form-urlencoded') return fail('Use the sign-in form.',403)
    const raw = await readBody(request)
    if (raw instanceof Response) return raw
    const response = new URLSearchParams(raw).get('cf-turnstile-response')
    if (!response || response.length > 2048) return fail('Complete the verification first.',400)
    const check = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method:'POST', body:new URLSearchParams({secret:env.TURNSTILE_SECRET!,response}), signal:AbortSignal.timeout(8000),redirect:'manual',
    })
    // Workers returns redirects in manual mode. Reject them before parsing any body.
    if (!check.ok) return fail('Verification unavailable. Go back and try again.',503)
    const result = await check.json<{success:boolean;hostname:string}>()
    if (result.success !== true || result.hostname !== url.hostname) return fail('Verification expired. Go back and try again.',403)
    await env.DB.prepare('INSERT INTO login_challenges VALUES(?,?)').bind(await hash(state),Date.now()+600000).run()
  }
  const verifier = random()
  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID!, redirect_uri: url.origin + callbackPath,
    response_type: 'code', scope: 'openid email', state, prompt: 'select_account',
    code_challenge_method: 'S256', code_challenge: await hash(verifier),
  })
  return new Response(null, { status: 303, headers: {
    Location: `https://accounts.google.com/o/oauth2/v2/auth?${params}`,
    'Set-Cookie': setCookie(flowCookie, [state, verifier, encodeURIComponent(returnPath(url.searchParams.get('next')))].join('.'), 600),
    'Cache-Control': 'no-store',
  } })
}

export async function finishSignIn(request: Request, env: AuthEnv) {
  const url = new URL(request.url)
  const flow = cookie(request, flowCookie) ?? ''
  const expected = flow.slice(0, 43)
  const verifier = flow.slice(44, 87)
  const code = url.searchParams.get('code')
  const headers = new Headers({ 'Cache-Control': 'no-store' })
  headers.append('Set-Cookie', setCookie(flowCookie, '', 0))
  const redirect = (where: string) => {
    headers.set('Location', where)
    return new Response(null, { status: 303, headers })
  }
  if (!expected || !verifier || !code || expected !== url.searchParams.get('state') || !authConfigured(env)) {
    return redirect('/?signin=retry')
  }
  if (!/^[\w-]{43}$/.test(expected) || !/^[\w-]{43}$/.test(verifier) || code.length > 2048) return redirect('/?signin=retry')
  if (publicMode(env)) {
    const used = await env.DB.prepare('DELETE FROM login_challenges WHERE state = ? AND expires > ?').bind(await hash(expected), Date.now()).run()
    if (!used.meta.changes) return redirect('/?signin=retry')
  }
  const deadline = AbortSignal.timeout(10000)
  const result = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', signal: deadline, redirect: 'manual',
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID!, client_secret: env.GOOGLE_CLIENT_SECRET!,
      code, code_verifier: verifier, grant_type: 'authorization_code', redirect_uri: url.origin + callbackPath,
    }),
  })
  if (!result.ok) return redirect('/?signin=retry')
  const credentials = await result.json<{ access_token?: string }>()
  if (!credentials.access_token) return redirect('/?signin=retry')
  const profile = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    signal: deadline, redirect: 'manual', headers: { Authorization: `Bearer ${credentials.access_token}` },
  })
  if (!profile.ok) return redirect('/?signin=retry')
  const identity = await profile.json<{ sub?:string; email?: string; email_verified?: boolean }>()
  const email = typeof identity.email === 'string' ? identity.email.toLowerCase() : ''
  const sub = identity.sub
  if (identity.email_verified !== true || !email || email.length > 254 || typeof sub !== 'string' || !sub || sub.length > 255) return redirect('/?signin=denied')
  const owner = email === env.OWNER_EMAIL!.trim().toLowerCase()
  if (!owner && !publicMode(env)) return redirect('/?signin=denied')
  const salt = await identitySalt(env.DB)
  const subject = await hash(salt + ':google:' + sub)
  // A returning user may arrive before the first scheduled migration.
  await env.DB.prepare('UPDATE accounts SET subject_hash=?, legacy_subject=NULL WHERE legacy_subject=?').bind(subject,sub).run()
  if (owner) {
    await env.DB.prepare("UPDATE accounts SET subject_hash=? WHERE account='owner' AND subject_hash IS NULL AND legacy_subject IS NULL").bind(subject).run()
  }
  const lookup = () => env.DB.prepare('SELECT account,suspended FROM accounts WHERE subject_hash=?').bind(subject)
    .first<{account:string;suspended:number}>()
  let user = await lookup()
  if (!owner && !user) {
    const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown'
    if (!await allowed(env.DB, 'signup:'+await hash(salt + ':signup:' + ip),3600,5)) return limited(3600)
    const id = crypto.randomUUID()
    await env.DB.batch([
      env.DB.prepare('INSERT OR IGNORE INTO accounts(account,subject_hash) SELECT ?,? FROM controls WHERE signup=1').bind(id,subject),
      env.DB.prepare("INSERT INTO settings(account,cutoff) SELECT account,'00:00' FROM accounts WHERE account=?").bind(id),
      env.DB.prepare("INSERT INTO cutoff_history(account,effective_at,cutoff) SELECT account,0,'00:00' FROM accounts WHERE account=?").bind(id),
    ])
    user = await lookup()
  }
  if (!user || user.suspended || (user.account === 'owner') !== owner) return redirect('/?signin=denied')
  const token = random()
  const previous = cookie(request, sessionCookie)
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await hash(previous ?? '')),
    env.DB.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(Date.now()),
    env.DB.prepare('INSERT INTO sessions VALUES (?, ?, ?)').bind(await hash(token), Date.now() + sessionAge * 1000, user.account),
  ])
  headers.append('Set-Cookie', setCookie(sessionCookie, token, sessionAge))
  try {
    return redirect(returnPath(decodeURIComponent(flow.slice(88))))
  } catch {
    return redirect('/')
  }
}

export async function signOut(request: Request, env: AuthEnv) {
  const token = cookie(request, sessionCookie)
  if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await hash(token)).run()
  return new Response(null, { status: 204, headers: { 'Set-Cookie': setCookie(sessionCookie, '', 0) } })
}
