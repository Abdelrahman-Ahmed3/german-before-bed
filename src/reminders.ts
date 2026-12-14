import qrcode from 'qrcode-generator'
import { clockLabel, completionOn, dueReminders, nextLesson, zoneLabel, type PushDevice, type StudyState } from '../shared/study.ts'
import { escape } from './lesson-markup.ts'

export const deviceLabel = { phone: 'Phone', desktop: 'Desktop' }
export const remindersPath = '/?view=reminders'
export const scheduled = (state: StudyState) => Boolean(state.settings.study_days && state.settings.first_enabled)
export const localOnly = (state: StudyState) => state.preview && !state.vapidKey
const previewKey = (state: StudyState) => 'local-reminders:' + state.account

export function connected(state: StudyState, device: PushDevice, current: PushDevice) {
  if (!localOnly(state)) return state.destinations.includes(device)
  return device === current && localStorage.getItem(previewKey(state)) !== null
    && 'Notification' in window && Notification.permission === 'granted'
}

export function previewEnabled(state: StudyState, enabled: boolean) {
  if (enabled) localStorage.setItem(previewKey(state), String(Date.now()))
  else localStorage.removeItem(previewKey(state))
}

// The isolated preview has no push provider. Use the same time and completion
// rules, and let the browser show notifications only while the page is running.
export async function previewNotification(state: StudyState, reg: ServiceWorkerRegistration, test = false) {
  if (!localOnly(state)) return
  const started = localStorage.getItem(previewKey(state))
  if (!started || Notification.permission !== 'granted') {
    if (test) throw new Error('Enable notifications in this browser before testing.')
    return
  }
  if (test) {
    await reg.showNotification('German before bed', {
      body: 'Test reminder from this browser.', tag: 'local-test', data: {account:state.account, url:'/'},
    })
    return
  }
  const next = nextLesson(state.lessons)
  if (!next) return
  for (const slot of dueReminders(state.settings, Date.now())) {
    if (slot.dueAt < Number(started) || completionOn(state.lessons, slot.date)) continue
    const key = previewKey(state) + ':' + slot.kind
    if (localStorage.getItem(key) === slot.id) continue
    await reg.showNotification(slot.kind === 'first' ? 'German before bed' : 'Did you finish your German lesson?', {
      body: next.title, tag: slot.id,
      data: {account:state.account, url:'/?' + new URLSearchParams({lesson:next.id, day:slot.date})},
    })
    localStorage.setItem(key, slot.id)
  }
}

function phoneSetup(state: StudyState) {
  if (state.preview || location.protocol !== 'https:' || ['localhost','127.0.0.1','[::1]'].includes(location.hostname)) {
    return '<p>This preview only runs on this computer. The hosted tracker will show a QR code here for your phone.</p>'
  }
  // Share the public route only. Each phone must authenticate and grant permission.
  const link = location.origin + remindersPath
  const qr = qrcode(0, 'M')
  qr.addData(link)
  qr.make()
  return `<div class="phone-pair">
    <div class="phone-qr" role="img" aria-label="Scan to open reminder setup on your phone">${qr.createSvgTag({cellSize:5, margin:20, scalable:true})}</div>
    <div><p>Scan with your camera and open in Chrome on Android. Sign in with the same Google account, then choose <strong>Enable phone reminders</strong> and allow notifications.</p>
    <a class="phone-link" href="${escape(link)}">${escape(link)}</a></div>
    </div>`
}

export function deviceSetup(state: StudyState, current: PushDevice) {
  const { settings } = state
  const other = current === 'desktop' ? 'phone' : 'desktop'
  const here = connected(state, current, current)
  const paired = connected(state, other, current)
  const local = localOnly(state)
  const active = scheduled(state)
  const supported = 'Notification' in window && 'serviceWorker' in navigator && (local || 'PushManager' in window)
  const denied = supported && Notification.permission === 'denied'
  const deviceControls = (device: PushDevice) => `<div class="device-actions">
    <button class="button secondary" data-action="test" data-device="${device}" aria-label="Send test reminder to ${device}">Send test reminder</button>
    <button class="quiet" data-action="disconnect" data-device="${device}" aria-label="Disconnect ${device}">Disconnect</button>
  </div>`
  const unavailable = !state.vapidKey && !local ? 'Push delivery hasn’t been configured on this site yet.'
    : !supported ? 'Open this page in Chrome on Android or Chrome or Edge on desktop to turn on notifications.'
    : denied ? 'Notifications are blocked. Allow notifications in your browser’s site settings, then reload this page.' : ''
  return `<div class="device-setup">
    ${active ? `<p class="device-plan">Study days at ${clockLabel(settings.first_time)} (${escape(zoneLabel(settings.time_zone))}).${settings.follow_enabled ? ` One follow-up at ${clockLabel(settings.follow_time)} if you haven’t finished.` : ''}</p>`
      : '<p>Scheduled reminders are off. Choose study days and turn on reminders in your schedule first.</p><a class="text-link" href="/?view=settings#schedule" data-local>Edit schedule</a>'}
    <section>
      <h3>${deviceLabel[current]} ${here ? 'connected' : 'notifications'}</h3>
      ${local ? '<p class="muted">Local preview reminders work only while this tab is open and running.</p>' : ''}
      ${active && unavailable ? `<p>${unavailable}</p>` : ''}
      ${active && !unavailable && !here ? `<p>Choose Allow when your browser asks. No app download is needed.</p>
        <button class="button primary" data-action="enable">Enable ${current} reminders</button>` : ''}
      ${here ? deviceControls(current) : ''}
      ${here && !local && !unavailable && active ? `<button class="quiet" data-action="enable">Reconnect this ${current}</button>` : ''}
    </section>
    ${active || paired ? `<section>
      <h3>${paired ? deviceLabel[other] + ' connected' : other === 'phone' ? 'Want reminders on your phone too?' : 'Want reminders on your desktop too?'}</h3>
      ${paired ? deviceControls(other) : ''}
      ${active && !paired && other === 'phone' ? `<p>The QR code opens this website in your browser. It doesn’t download or install an app.</p>${phoneSetup(state)}`
        : active && !paired ? '<p>Open this tracker in Chrome or Edge on your computer. Sign in with the same account and enable desktop reminders in Settings.</p>' : ''}
    </section>` : ''}
  </div>`
}
