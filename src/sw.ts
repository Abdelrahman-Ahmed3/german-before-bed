import { drainQueue } from './storage.ts'
import { sessionMatches } from './session.ts'

interface Reminder {
  account: string
  id: string
  title: string
  body: string
  url: string
  lessonId: string
  kind: 'first' | 'follow' | 'test'
  expiresAt: number
}

const sw = globalThis as unknown as ServiceWorkerGlobalScope
declare const __TRACKER_BUILD__: string
const cacheName = `german-study-shell-${__TRACKER_BUILD__}`

sw.addEventListener('install', (event: ExtendableEvent) => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName)
    const shell = await fetch('/', { cache: 'reload', signal: AbortSignal.timeout(10000) })
    if (!shell.ok) throw new Error('Tracker shell could not be cached')
    const html = await shell.clone().text()
    const assets = Array.from(html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g), match => match[1])
    await cache.addAll([...assets, '/icon-192.png', '/icon-512.png', '/app.webmanifest'])
    const stylesheet = assets.find(path => path.endsWith('.css'))
    const css = stylesheet ? await (await cache.match(stylesheet))?.text() : ''
    const fonts = Array.from((css ?? '').matchAll(/url\((\/assets\/[^)]+\.woff2)\)/g), match => match[1])
    if (fonts.length) await cache.addAll(fonts)
    await cache.put('/', shell)
    await sw.skipWaiting()
  })())
})

sw.addEventListener('activate', (event: ExtendableEvent) => {
  event.waitUntil((async () => {
    const cacheKeys = await caches.keys()
    await Promise.all(cacheKeys.filter(key => key.startsWith('german-study-shell-') && key !== cacheName)
      .map(key => caches.delete(key)))
    await sw.clients.claim()
  })())
})

sw.addEventListener('fetch', (event: FetchEvent) => {
  const url = new URL(event.request.url)
  if (event.request.method !== 'GET' || url.origin !== sw.location.origin || url.pathname.startsWith('/api/')) return
  if (event.request.mode === 'navigate' && url.pathname === '/') {
    event.respondWith(fetch(event.request, { signal: AbortSignal.timeout(10000) }).catch(async () => (await caches.match('/')) ?? Response.error()))
  } else if (url.pathname.startsWith('/assets/')) {
    event.respondWith((async () => {
      const cached = await caches.match(event.request)
      if (cached) return cached
      const response = await fetch(event.request, { signal: AbortSignal.timeout(10000) })
      if (response.ok) await (await caches.open(cacheName)).put(event.request, response.clone())
      return response
    })())
  }
})

sw.addEventListener('push', (event: PushEvent) => {
  event.waitUntil((async () => {
    if (!event.data) return
    const reminder = event.data.json() as Reminder
    if (!reminder.id || !reminder.url.startsWith('/?') || Date.now() >= reminder.expiresAt) return
    if (!await sessionMatches(reminder.account).catch(() => false)) return
    const recent = await sw.registration.getNotifications({ tag: reminder.id })
    if (recent.length) return
    const options = {
      body: reminder.body, icon: '/icon-192.png', tag: reminder.id, renotify: false,
      data: reminder,
      actions: reminder.kind === 'follow' ? [{ action: 'review', title: 'Check in' }] : [],
    }
    await sw.registration.showNotification(reminder.title, options)
  })())
})

async function openCheckIn(path: string) {
  const url = new URL(path, sw.location.origin)
  if (url.origin !== sw.location.origin) return
  const windows = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true })
  const existing = windows.find(client => new URL(client.url).origin === url.origin)
  if (existing) {
    const navigated = await existing.navigate(url.href)
    if (navigated) {
      await navigated.focus()
      return
    }
  }
  await sw.clients.openWindow(url.href)
}

sw.addEventListener('notificationclick', (event: NotificationEvent) => {
  const reminder = event.notification.data as Reminder | undefined
  event.notification.close()
  if (!reminder) return
  event.waitUntil(sessionMatches(reminder.account).catch(() => false).then(matches =>
    openCheckIn(matches ? reminder.url : '/')))
})

sw.addEventListener('sync', ((event: ExtendableEvent & { tag: string }) => {
  if (!/^study-actions:(owner|[a-f0-9-]{36})$/.test(event.tag)) return
  const account = event.tag.slice(14)
  event.waitUntil(sessionMatches(account).then(matches => matches ? drainQueue(account) : undefined))
}) as EventListener)
