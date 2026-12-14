import '@fontsource-variable/bricolage-grotesque'
import '@fontsource/noto-sans-arabic/arabic-500.css'
import './style.css'
import './course.css'
import {
  localClock, zoneLabel, clockLabel, completionOn, dateLabel, enabledOn, minute,
  secondPlaylist, validHomework, nextLesson, shiftDate, studyDate, weekdayLabel, weekdays, weekOrder,
} from '../shared/study.ts'
import type { Lesson, PushDevice, Settings, StudyAction, StudyState } from '../shared/study.ts'
import { clipUrl, escape } from './lesson-markup.ts'
import { lessonHeading } from './lesson-heading.ts'
import { deviceLabel, deviceSetup, connected, scheduled, remindersPath, localOnly, previewEnabled, previewNotification } from './reminders.ts'
import { needsGuide, openGuide, studyFields, reminderFields, updateSchedule, readSchedule } from './guide.ts'
import { activityContent, pacePanel, playlistList, playlistMap } from './progress-view.ts'
import { adminPanel, assignment, editHomework, homeworkHistory, pendingHomework, reviewHomework, assessment, memberLabel } from './course.ts'
import { questions } from '../shared/assessment.ts'
import { currentAccount, selectAccount, clearDeviceData, removeSnapshot, drainQueue, enqueue, readCache, readQueue, readReceipt, requestBackgroundSync, saveCache } from './storage.ts'
import { apiBase } from '../shared/api.ts'
import { offlineAccount } from './session.ts'
import type { Receipt } from './storage.ts'

const app = document.querySelector<HTMLDivElement>('#app')!
const connectionStatus = document.querySelector<HTMLParagraphElement>('#connection-status')!
const currentDevice: PushDevice = /Android|iPhone|iPad/i.test(navigator.userAgent) ? 'phone' : 'desktop'
const icons = {
  play: '<path d="M8 5v14l11-7z" fill="currentColor" stroke="none"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  calendar: '<rect x="4" y="6" width="16" height="15" rx="3"/><path d="M8 3v5m8-5v5M4 11h16"/>',
  bell: '<path d="M18 9a6 6 0 0 0-12 0c0 7-2 7-2 8h16c0-1-2-1-2-8m-8 11a2 2 0 0 0 4 0"/>',
  arrow: '<path d="M5 12h13m-5-5 5 5-5 5"/>',
  skip: '<path d="m6 6 9 6-9 6zm12 0v12"/>',
} as const
const icon = (name: keyof typeof icons) =>
  `<svg aria-hidden="true" class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${icons[name]}</svg>`
let state: StudyState | undefined
let queue: StudyAction[] = []
let receipt: Receipt | undefined
let checked = false
let online = true
let syncFailed = false
let signInConfigured = true
let needsSignIn = false
let dirty = false
let busy = false
let hint = ''
let hintArea = ''
let refreshing: Promise<void> | undefined
let lastStudyDate = ''
let activityPage = 0
let activityDate = ''

const params = () => new URLSearchParams(location.search)
const view = () => params().get('view') ?? 'today'
const date = () => studyDate(Date.now(), state?.settings.cutoff ?? '00:00', state?.settings.time_zone)
let siteKey = ''
const activeKey = () => 'active-lesson:' + currentAccount()
function startLesson(next?: Lesson) {
  if (next && !pendingHomework(effectiveLessons()).length) localStorage.setItem(activeKey(),next.id)
  navigate('/')
}
const accountKey = 'tracker-account'
const tabAccount = () => offlineAccount(sessionStorage.getItem(accountKey),localStorage.getItem(accountKey))
function checkOtherTab() {
  if (!currentAccount() || currentAccount() === tabAccount()) return
  app.replaceChildren()
  sessionStorage.removeItem(accountKey)
  location.replace('/')
}
window.addEventListener('storage', event => { if (event.key === accountKey) checkOtherTab() })

async function changeBrowserAccount(account: string) {
  const previous = localStorage.getItem(accountKey)
  if (account) {
    sessionStorage.setItem(accountKey,account)
    localStorage.setItem(accountKey,account)
  } else {
    sessionStorage.removeItem(accountKey)
    localStorage.removeItem(accountKey)
  }
  if (!previous || previous === account) return
  // Keep the old account's unsynced outbox separate until it signs in again.
  localStorage.removeItem('active-lesson:'+previous)
  await removeSnapshot(previous).catch(() => {})
  const reg = await registration
  if (!reg) return
  for (const notification of await reg.getNotifications().catch(() => [])) notification.close()
  const subscription = await reg.pushManager?.getSubscription().catch(() => null)
  if (subscription) await subscription.unsubscribe().catch(() => false)
}

async function request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(apiBase+path, {
    method, signal: AbortSignal.timeout(path.endsWith('/test') ? 18000 : 10000),
    headers: method === 'GET' ? undefined : { 'X-Study-Account':currentAccount(), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const value: unknown = await response.json()
  if (!response.ok) {
    if (response.status === 401) siteKey = (value as {siteKey?:string}).siteKey ?? ''
    const failure = value as { message: string; signInConfigured?: boolean }
    throw Object.assign(new Error(failure.message), { code: response.status, configured: failure.signInConfigured })
  }
  return value as T
}

function showHint(message: string) {
  hint = message
  const status = document.querySelector(hintArea ? `#${hintArea} .status` : '#status')
  if (status) status.textContent = message
}

function navigate(path: string, replace = false) {
  if (replace) history.replaceState(null, '', path)
  else history.pushState(null, '', path)
  dirty = false
  hint = ''
  hintArea = ''
  render()
  document.querySelector<HTMLElement>('main')?.focus({ preventScroll: true })
  if (!replace) window.scrollTo(0, 0)
}

function revealPageAnchor(focus = false) {
  if (!location.hash) return
  const target = document.getElementById(location.hash.slice(1))
  target?.scrollIntoView()
  if (focus && target?.hasAttribute('tabindex')) target.focus({ preventScroll: true })
}

const creatorLink = '<a href="https://www.youtube.com/@learngermanonlinegermantoo3754" target="_blank" rel="noopener noreferrer" aria-label="Germantoon on YouTube (opens in a new tab)">Germantoon</a>'

function shell(content: string) {
  const active = view() === 'reminders' ? 'settings' : view()
  const tabs = [['today', '/', 'Today'], ['progress', '/?view=progress', 'Progress'], ['settings', '/?view=settings', 'Settings']]
  return `<header class="top"><div class="top-inner">
    <a class="brand" href="/" data-local><span class="brand-mark" aria-hidden="true">De<span>.</span></span>German before bed</a>
    <nav aria-label="Tracker">${tabs.map(([id, href, label]) =>
      `<a href="${href}" data-local${id === active ? ' aria-current="page"' : ''}>${label}</a>`).join('')}</nav>
  </div></header>
  <main class="page" id="main" tabindex="-1">${content}</main>
  <footer class="site-footer"><span>Website built by <a href="https://abdoahmed.com/">Abdelrahman Ahmed</a></span>
    <span>German lessons by ${creatorLink}</span>
    <span>Questions or feedback? <a href="mailto:me@abdoahmed.com">me@abdoahmed.com</a></span>
  </footer>`
}

function effectiveLessons() {
  const lessons = state!.lessons.map(lesson => ({ ...lesson }))
  const apply = (action: StudyAction, creditedDate?: string) => {
    const lesson = lessons.find(item => item.id === action.lessonId)
    if (!lesson) return
    if (action.status === 'confirm' || action.status === 'edit') {
      if ((lesson.revision ?? lesson.action_id) !== action.replaces) return
      lesson.revision = action.id
      lesson.confirmed = Number(action.status === 'confirm')
      if (action.status === 'edit') lesson.homework = action.homework
    } else if (action.status === 'undo') {
      if (lesson.action_id !== action.replaces) return
      Object.assign(lesson, {
        homework:null, confirmed:0, revision:null, status: null, study_date: null, happened_at: null, action_id: null,
        undone_at: Math.max(action.happenedAt, lesson.happened_at ?? 0),
      })
    } else if (!lesson.status && (lesson.undone_at ?? -1) < action.happenedAt) {
      Object.assign(lesson, {
        homework: action.status === 'completed' ? action.homework : null, confirmed:0, revision:null,
        status: action.status, happened_at: action.happenedAt, action_id: action.id,
        study_date: creditedDate ?? studyDate(action.happenedAt, state!.settings.cutoff, state!.settings.time_zone),
      })
    }
  }
  if (receipt?.outcome === 'saved') apply(receipt.action, receipt.date)
  for (const action of queue) apply(action)
  return lessons
}

const statusLine = (area = '') => `<p${area ? '' : ' id="status"'} class="status" role="status">${hintArea === area ? escape(hint) : ''}</p>`
const videoLink = (lesson: Lesson) => `<a class="button watch" href="${clipUrl(lesson)}" target="_blank"
  rel="noopener noreferrer" aria-label="Watch on YouTube (opens in a new tab)">${icon('play')}YouTube</a>`
const badge = (lesson: Lesson, lessons: Lesson[]) => {
  const course = state!.courses.find(item => item.id === lesson.course_id)
  const ordered = lessons.filter(item => item.course_id === lesson.course_id && item.available)
  const number = ordered.findIndex(item => item.id === lesson.id) + 1
  return `<span class="course-label">${escape(course?.label ?? 'German A1')}</span>
    ${number ? `<span>Video ${number} of ${ordered.length}</span>` : ''}`
}

function studyWeek(today: string) {
  const settings = state!.settings
  return `<section class="week-panel" aria-labelledby="week-title">
      <h2 id="week-title">${icon('calendar')}Study week</h2>
      <ol class="weekdays" aria-label="Recurring study weekdays">${weekOrder.map(day => {
        const active = Boolean(settings.study_days & (1 << day))
        const current = new Date(today).getUTCDay() === day
        return `<li class="${active ? 'study' : 'rest'}${current ? ' current' : ''}" title="${weekdays[day]}">
          <span aria-hidden="true">${weekdays[day].slice(0, 2)}</span>
          <span class="day-dot" aria-hidden="true"></span>
          <span class="sr-only">${weekdays[day]}${current ? ', current study date' : ''}, ${active ? 'study day' : 'no assignment'}</span>
        </li>`
      }).join('')}</ol>
      <div class="week-links">
        <a href="/?view=settings" data-local class="text-link">Edit schedule</a>
      </div>
    </section>`
}

const activeCourse = (next: Lesson | undefined) =>
  state!.courses.find(course => course.id === next?.course_id) ?? state!.courses.at(-1)

function lessonCard(lesson: Lesson, lessons: Lesson[], today: string, checkIn: boolean, replayReturn?: string) {
  return `<article class="lesson-card" aria-labelledby="lesson-heading">
    <div class="lesson-top">
      <h1 id="lesson-heading" class="lesson-heading" dir="auto">${escape(lessonHeading(lesson))}</h1>
      <div class="lesson-meta">${badge(lesson, lessons)}</div>
      ${checkIn && params().get('day') !== today ? `<p class="reminder-context">Opened from a reminder. Completion counts for ${weekdayLabel(today)}.</p>` : ''}
    </div>
    ${/^[\w-]{11}$/.test(lesson.video_id) ? `<iframe class="player" title="${escape(lesson.title)}"
      src="https://www.youtube-nocookie.com/embed/${lesson.video_id}" referrerpolicy="strict-origin-when-cross-origin"
      allow="encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe>` : ''}
    ${replayReturn ? `<div class="lesson-foot replay-foot">
      <div><p class="lesson-credit">Video by ${creatorLink}</p><p>Replay · Your progress stays the same.</p></div>
      <a class="button primary" href="${replayReturn}" data-local>${replayReturn === '/' ? 'Back to Today' : 'Back to current lesson'}</a>
    </div>` : `<div class="lesson-foot">
      <div class="actions">${videoLink(lesson)}
        <button class="button done" data-action="completed" data-lesson="${escape(lesson.id)}">${icon('check')}Done</button>
      </div>
      <div id="assignment" hidden>${assignment(lesson)}</div>
      ${statusLine()}
      <div class="skip-zone"><span class="lesson-credit">Video by ${creatorLink}</span>
        <button class="quiet" data-action="skipped" data-lesson="${escape(lesson.id)}">${icon('skip')}Skip this lesson</button></div>
    </div>`}
  </article>`
}

function quietCard(heading: string, body: string, controls = '') {
  return `<article class="quiet-card"><h1>${heading}</h1><p>${body}</p>${controls}${statusLine()}</article>`
}

function completedCard(lesson: Lesson, lessons: Lesson[], next: Lesson | undefined, checkIn: boolean) {
  const credited = lesson.study_date ?? date()
  return `<article class="completed-card" aria-labelledby="lesson-heading">
    <div class="celebration-mark">${icon('check')}</div>
    <div class="lesson-meta">${badge(lesson, lessons)}</div>
    <h1 id="lesson-heading" tabindex="-1">${weekdayLabel(credited)}’s lesson is done.</h1>
    <p class="credited-title" dir="auto">${escape(lessonHeading(lesson))}</p>
    <p class="confirmation" role="status">Saved for ${dateLabel(credited)}.</p>
    ${homeworkHistory(lesson)}
    ${next
      ? `<button data-action="start" class="button primary">Start next lesson ${icon('arrow')}</button>` : '<p>Playlist finished.</p>'}
    ${checkIn ? '<a href="/" class="text-link" data-local>Back to today</a>' : ''}
    ${statusLine()}
  </article>`
}

function todayPage() {
  const today = date()
  const lessons = effectiveLessons()
  const completed = completionOn(lessons, today)
  const next = nextLesson(lessons)
  const course = activeCourse(next)
  const targetId = params().get('lesson')
  const target = targetId ? lessons.find(lesson => lesson.id === targetId) : undefined
  const extra = !!next && localStorage.getItem(activeKey()) === next.id
  const assignments = pendingHomework(lessons)
  const pending = assignments[0]
  const last = lessons.filter(l => l.status === 'completed').sort((a,b) => b.happened_at! - a.happened_at!)[0]
  const study = enabledOn(state!.settings.study_days, today)
  const blocked = !!pending || (next?.course_id === secondPlaylist && !state!.passed)
  const playId = params().get('play')
  const selected = lessons.find(l => l.available && l.course_id === course?.id && l.video_id === playId)
  let playing: string | undefined
  let card: string
  if (selected?.status && (!blocked || selected.status === 'completed')) {
    playing = selected.id
    card = lessonCard(selected, lessons, today, false, next && !blocked ? '/?play='+encodeURIComponent(next.video_id) : '/')
  } else if (pending) {
    card = `<article class="quiet-card homework-card" aria-labelledby="lesson-heading">
      <div class="lesson-meta">${badge(pending, lessons)}</div>
      <h1 id="lesson-heading" tabindex="-1">Homework pending</h1>
      <p class="confirmation" role="status">Saved for ${dateLabel(pending.study_date!)}.</p>
      ${reviewHomework(pending,assignments.length > 1,next)}
      ${statusLine()}
    </article>`
  } else if (targetId && !target) {
    card = quietCard('Lesson unavailable', 'Open Today for your current lesson.', '<a class="button primary" href="/" data-local>Back to today</a>')
  } else if (target?.status === 'completed') {
    card = completedCard(target, lessons, next, true)
  } else if (target && target.id !== next?.id) {
    card = quietCard('This check-in has closed', escape(lessonHeading(target)),
      `<div class="actions">${target.available ? videoLink(target) : ''}<a class="button primary" href="/" data-local>Back to today</a></div>`)
  } else if (completed && !extra && !target && (!selected || selected !== next)) {
    card = completedCard(completed, lessons, next, false)
  } else if (next?.course_id === secondPlaylist && !state!.passed) {
    card = assessment()
  } else if (!next) {
    card = quietCard('Playlist finished', 'You’ve worked through all the available lessons.',
      '<a class="button primary" href="/?view=settings#courses" data-local>View playlists</a>')
  } else if (study || extra || target || selected === next) {
    playing = next.id
    card = lessonCard(next, lessons, today, Boolean(target))
  } else {
    card = quietCard('Rest day', 'Your next lesson will be here when you’re ready.',
      `<button class="button primary" data-action="start">Start next lesson</button>`)
  }
  const day = weekdayLabel(today)
  const local = localClock(Date.now(), state!.settings.time_zone)
  return `<div class="date-line"><div>${icon('calendar')}<time datetime="${today}">${dateLabel(today)}</time></div>
    <span class="date-rule" aria-hidden="true"></span>
    ${state!.settings.cutoff === '00:00' ? '' : `<span class="cutoff">${icon('clock')}${day === weekdayLabel(local.date) ? '' : `Still ${day} until the `}${clockLabel(state!.settings.cutoff)} ${escape(zoneLabel(state!.settings.time_zone))} cutoff</span>`}
    </div>
    <div class="study-grid">
      ${card}
      <aside class="study-side" aria-label="Study plan">
        ${last && !pending && target?.status !== 'completed' && (!completed || extra || target)
          ? `<section class="last-homework"><h2>Last lesson</h2><p dir="auto">${escape(lessonHeading(last))}</p>
            ${homeworkHistory(last)}</section>` : ''}
        ${course ? pacePanel(course, state!.lessons, today, state!.settings.study_days, true) : ''}
        ${studyWeek(today)}
      </aside>
      ${course ? playlistMap(course, lessons, next?.id, playing, blocked) : ''}
    </div>`
}

function progressPage() {
  const lessons = effectiveLessons()
  const pending = pendingHomework(lessons)[0]
  const next = nextLesson(lessons)
  const course = activeCourse(next)
  const today = date()
  return `<div class="section-heading"><h1>Progress</h1></div>
    ${pending ? `<p class="homework-notice">Homework pending · ${escape(lessonHeading(pending))}
      <a href="/" data-local class="text-link">Review homework</a></p>` : ''}
    <div class="progress-overview">
      <section id="study-activity" class="activity-panel" aria-labelledby="activity-title">
        ${activityContent(state!.lessons, today, activityPage, activityDate)}
      </section>
      ${course ? pacePanel(course, state!.lessons, today, state!.settings.study_days) : ''}
    </div>
    <div id="progress-update">${statusLine('progress-update')}</div>
    <div class="progress-lists">
      ${state!.courses.map(playlist => playlistList(playlist, lessons, next?.id)).join('')}
    </div>`
}

function updateActivity(panel: HTMLElement, selector: string) {
  const previousScroll = panel.querySelector('.activity-scroll')?.scrollLeft ?? 0
  panel.innerHTML = activityContent(state!.lessons, date(), activityPage, activityDate)
  const scroll = panel.querySelector('.activity-scroll')!
  scroll.scrollLeft = previousScroll
  const focus = panel.querySelector<HTMLElement>(selector) ?? panel.querySelector<HTMLElement>('[data-activity-date][tabindex="0"]')
  focus?.focus({ preventScroll: true })
  if (focus?.hasAttribute('data-activity-date')) {
    const viewport = scroll.getBoundingClientRect()
    const day = focus.getBoundingClientRect()
    if (day.left < viewport.left) scroll.scrollLeft += day.left - viewport.left - 4
    if (day.right > viewport.right) scroll.scrollLeft += day.right - viewport.right + 4
  }
}

function remindersPage() {
  return `<article id="reminders" class="settings-section reminder-page">
    <h1>${icon('bell')}Reminder devices</h1>
    ${statusLine('reminders')}
    ${deviceSetup(state!, currentDevice)}
    <div class="reminder-exit"><a href="/" class="button secondary" data-local>Go to Today</a>
      <a class="text-link" href="/?view=settings" data-local>Settings</a></div>
  </article>`
}

function settingsPage() {
  const { settings, deliveries } = state!
  const deliveryLabel = { first: 'Lesson reminder', follow: 'Follow-up', test: 'Test reminder' }
  const statusLabel = { sending: 'Sending', sent: 'Accepted by push service', retry: 'Retrying', failed: 'Send failed', expired: 'Expired' }
  return `<div class="section-heading"><h1>Settings</h1></div>
    <div class="settings-panel">
      <form id="schedule" class="settings-section">
        <h2>Study schedule</h2>
        ${studyFields(settings)}
        ${reminderFields(settings)}
        <button class="button primary" type="submit">Save schedule</button>
        ${statusLine('schedule')}
      </form>
      <div class="settings-side">
        <section class="settings-section" id="reminders">
          <h2>${icon('bell')}Reminder devices</h2>
          ${statusLine('reminders')}
          ${deviceSetup(state!, currentDevice)}
          ${deliveries.length ? `<h3>Recent sends</h3><ul class="deliveries">${deliveries.map(delivery => {
            const local = localClock(delivery.updated_at, settings.time_zone)
            return `<li><span>${deviceLabel[delivery.device ?? 'phone']} · ${deliveryLabel[delivery.kind]}
              <small>${dateLabel(local.date)}, ${clockLabel(local.time)}</small></span><strong>${statusLabel[delivery.status]}</strong></li>`
          }).join('')}</ul>` : ''}
        </section>
        <section class="settings-section" id="courses">
          <h2>Playlists</h2>
          ${pendingHomework(effectiveLessons()).length ? '<a href="/" data-local class="text-link">Finish homework to continue</a>'
            : `<ul class="playlists">${state!.courses.map(course => `<li><a href="https://www.youtube.com/playlist?list=${encodeURIComponent(course.id)}"
            target="_blank" rel="noopener noreferrer">${escape(course.label)} on YouTube</a>
            </li>`).join('')}</ul>`}
        </section>
        <section class="settings-section">
          <h2>Getting started</h2>
          <button class="button secondary" data-action="guide">Run setup again</button>
        </section>
        ${adminPanel(state!.admin)}
        ${state!.preview ? '' : `<section class="settings-section" id="account"><h2>Account</h2>
          <p>${state!.account === 'owner' ? 'Owner' : memberLabel(state!.account)}</p>
          <button class="button secondary" data-action="signout">Sign out</button>${statusLine('account')}</section>`}
      </div>
    </div>`
}

async function saveSchedule(settings: Settings) {
  const account = currentAccount()
  await request('settings', 'PUT', settings)
  if (!state || state.account !== account || currentAccount() !== account) throw new Error('Account changed. Reload the tracker.')
  state.settings = settings
  state.setupComplete = true
  dirty = false
  hint = 'Schedule saved.'
  await saveCache(state).catch(() => {})
}

function afterScheduleSave(fromSetup: boolean) {
  app.querySelector('dialog')?.close()
  if (state && scheduled(state) && (fromSetup || !connected(state, currentDevice, currentDevice))) {
    navigate(remindersPath)
    hintArea = 'reminders'
    showHint('Schedule saved. Choose where to get reminders.')
    return
  }
  hintArea = view() === 'settings' ? 'schedule' : ''
  render()
  if (fromSetup) {
    app.querySelector('main')?.focus({ preventScroll: true })
    window.scrollTo(0, 0)
  }
}

function setup(replay: boolean) {
  openGuide(app, state!, async settings => {
    await saveSchedule(settings)
    afterScheduleSave(true)
  }, replay)
}

function updateConnectionStatus() {
  let message = ''
  if (state && !online) message = queue.length ? 'Offline. Progress saved on this device.' : 'Offline'
  else if (state && syncFailed && queue.length) message = 'Progress saved on this device. Sync will retry.'
  if (connectionStatus.textContent !== message) connectionStatus.textContent = message
}

function render() {
  updateConnectionStatus()
  if (!state) {
    if (!checked) return
    const next = location.search && !params().has('signin') ? `/?${params()}` : '/'
    const outcome = params().get('signin')
    const authError = outcome === 'denied' ? 'This account does not have access. Check with the tracker owner.'
      : outcome === 'retry' ? 'Google sign-in could not finish. Try again.' : ''
    app.innerHTML = shell(needsSignIn
      ? quietCard('German before bed', authError || (signInConfigured ? 'Sign in to open your lessons.' : 'Google sign-in is still being set up.'),
        signInConfigured && siteKey ? `<form method="post" action="${apiBase}auth/login?next=${encodeURIComponent(next)}">
          <div class="cf-turnstile" data-sitekey="${escape(siteKey)}"></div><button class="button primary" type="submit">Sign in with Google</button></form>`
          : signInConfigured ? `<a class="button primary" href="${apiBase}auth/login?next=${encodeURIComponent(next)}">Sign in with Google</a>` : '')
      : quietCard('Tracker unavailable', 'Connect to the internet and try opening the tracker again.',
        '<button class="button primary" data-action="retry">Try again</button>'))
    if (needsSignIn && siteKey && document.querySelector('#verification')) {
      const turnstile = (window as Window & {turnstile?:{ render(node:Element,options:{sitekey:string}):string }}).turnstile
      const widget = document.querySelector('.cf-turnstile')
      if (turnstile && widget) turnstile.render(widget,{sitekey:siteKey})
    } else if (needsSignIn && siteKey) {
      const script = document.createElement('script')
      script.id = 'verification'
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js'
      document.head.append(script)
    }
    return
  }
  if (app.querySelector('dialog[open]')) return
  lastStudyDate = date()
  const contents = view() === 'reminders' ? remindersPage()
    : view() === 'settings' ? settingsPage() : view() === 'progress' ? progressPage() : todayPage()
  app.innerHTML = shell(`${state.preview ? '<p class="preview">Local preview<span>Progress stays on this computer</span></p>' : ''}${contents}`)
  const schedule = app.querySelector<HTMLFormElement>('#schedule')
  if (schedule) updateSchedule(schedule)
  if (online && !queue.length && needsGuide(state, params())) setup(false)
}

async function refresh(forceRender = false) {
  if (refreshing) {
    await refreshing
    if (forceRender) return refresh(true)
    return
  }
  refreshing = (async () => {
    const before = JSON.stringify([state, queue, receipt, online, needsSignIn])
    const firstCheck = !checked
    let failed = false
    try {
      let latest = await request<StudyState>('state')
      if (latest.account !== currentAccount()) {
        if (currentAccount()) {
          dirty = false
          state = undefined
          queue = []
          receipt = undefined
          hint = ''
          activityDate = ''
          activityPage = 0
        }
        app.replaceChildren()
        await changeBrowserAccount(latest.account)
        selectAccount(latest.account)
      }
      if ((await readQueue().catch(() => [])).length) {
        await drainQueue(latest.account).catch(() => { failed = true })
        latest = await request<StudyState>('state')
        if (latest.account !== currentAccount()) { location.reload(); return }
      }
      if (tabAccount() !== latest.account) { checkOtherTab(); return }
      state = latest
      online = true
      needsSignIn = false
      await saveCache(latest).catch(() => {})
    } catch (cause) {
      if ((cause as { code?: number }).code === 401) {
        if (state) app.replaceChildren()
        dirty = false
        state = undefined
        queue = []
        receipt = undefined
        selectAccount('')
        await changeBrowserAccount('')
        needsSignIn = true
        signInConfigured = (cause as { configured?: boolean }).configured !== false
      } else {
        online = false
        if (!currentAccount() && !navigator.onLine) selectAccount(tabAccount())
        if (currentAccount() && currentAccount() === tabAccount()) {
          const cached = await readCache().catch(() => undefined)
          if (cached?.account === currentAccount()) state ??= cached
        } else if (currentAccount()) { checkOtherTab(); return }
      }
    }
    const previousReceipt = receipt?.action.id
    queue = await readQueue().catch(() => queue)
    syncFailed = failed
    updateConnectionStatus()
    receipt = await readReceipt().catch(() => receipt)
    if (receipt && receipt.action.id !== previousReceipt && receipt.outcome !== 'saved') {
      hint = receipt.outcome === 'stale' ? 'This lesson already changed on another device.' : 'The lesson could not be saved. Try again.'
    }
    checked = true
    if (!dirty && (forceRender || firstCheck || lastStudyDate !== date()
      || before !== JSON.stringify([state, queue, receipt, online, needsSignIn]))) render()
  })().finally(() => { refreshing = undefined })
  return refreshing
}

async function mark(lessonId: string, status: NonNullable<Lesson['status']>, homework: string | null = null) {
  const undoneAt = effectiveLessons().find(lesson => lesson.id === lessonId)?.undone_at ?? -1
  const happenedAt = Math.max(Date.now(), undoneAt + 1)
  try {
    await enqueue({ id: crypto.randomUUID(), lessonId, happenedAt, ...(status === 'completed' ? {status,homework} : {status}) })
  } catch {
    showHint('This device could not save the lesson. Try again.')
    return
  }
  dirty = false
  queue = await readQueue()
  localStorage.removeItem(activeKey())
  const following = nextLesson(effectiveLessons())
  if (status === 'skipped' && following) localStorage.setItem(activeKey(),following.id)
  history.replaceState(null, '', '/')
  hintArea = ''
  hint = ''
  render()
  window.scrollTo(0, 0)
  void registration?.then(reg => reg && requestBackgroundSync(reg)).catch(() => {})
  await refresh(true)
  if (view() !== 'today') return
  const focus = document.querySelector<HTMLElement>('#lesson-heading') ?? document.querySelector('main')
  focus?.focus({ preventScroll: true })
}

async function undoProgress(lessonId: string, replaces: string) {
  const lesson = effectiveLessons().find(item => item.id === lessonId)
  if (!lesson || lesson.action_id !== replaces) {
    showHint('This lesson already changed. Refresh Progress to see its current state.')
    return
  }
  if (lesson.status === 'completed' && !confirm('Undo this completion? This removes the lesson’s date and homework. To change just the homework, cancel and use Add homework or Edit homework.')) return
  const id = crypto.randomUUID()
  const happenedAt = Math.max(Date.now(), lesson.happened_at ?? 0)
  try {
    await enqueue({ id, lessonId, status: 'undo', replaces, happenedAt })
  } catch {
    showHint('This device could not save the change. Try again.')
    return
  }
  queue = await readQueue()
  hint = ''
  render()
  void registration?.then(reg => reg && requestBackgroundSync(reg)).catch(() => {})
  await refresh(true)
  if (receipt?.action.id === id && receipt.outcome === 'saved') showHint('Progress undone.')
  document.getElementById(`video-${lessonId}`)?.focus({ preventScroll: true })
}



const registration = 'serviceWorker' in navigator
  ? navigator.serviceWorker.register('/sw.js', { type: 'module' }).catch(() => undefined)
  : undefined

async function enableReminders() {
  const account = currentAccount()
  const key = state?.vapidKey
  if (!state || (!key && !localOnly(state))) throw new Error('Reminders are unavailable on this site.')
  if (!('Notification' in window) || !registration) throw new Error('Open the tracker in Chrome or Microsoft Edge to enable reminders.')
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') throw new Error('Notifications are off. Allow them in site settings and try again.')
  if (!(await registration)) throw new Error('The tracker could not set up notifications. Reload and try again.')
  const worker = await navigator.serviceWorker.ready
  if (currentAccount() !== account) throw new Error('Account changed. Reload the tracker.')
  if (!key) {
    previewEnabled(state, true)
    return { message: 'Local reminders enabled. Try a test reminder.' }
  }
  const encoded = key.replaceAll('-', '+').replaceAll('_', '/')
  const applicationServerKey = Uint8Array.from(atob(encoded), character => character.charCodeAt(0))
  let subscription = await worker.pushManager.getSubscription()
  const previousKey = subscription?.options.applicationServerKey
  if (previousKey && new Uint8Array(previousKey).some((byte, index) => byte !== applicationServerKey[index])) {
    await subscription!.unsubscribe()
    subscription = null
  }
  subscription ??= await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey })
  if (currentAccount() !== account) throw new Error('Account changed. Reload the tracker.')
  return request<{ message: string }>(`push/${currentDevice}`, 'PUT', subscription.toJSON())
}

app.addEventListener('click', async event => {
  const hit = event.target as HTMLElement
  const activity = hit.closest<HTMLButtonElement>('[data-activity-date], [data-activity-page]')
  if (activity && state) {
    const panel = activity.closest<HTMLElement>('#study-activity')!
    const { activityDate: selected, activityPage: requested } = activity.dataset
    if (selected) {
      activityDate = selected
      updateActivity(panel, `[data-activity-date="${selected}"]`)
    } else {
      const page = Number(requested)
      const direction = activity.getAttribute('aria-label')
      activityPage = page
      activityDate = ''
      updateActivity(panel, `[data-activity-page][aria-label="${direction}"]:enabled`)
    }
    return
  }
  const element = hit.closest<HTMLElement>('[data-local], [data-action]')
  if (!element) return
  if (element.dataset.action === 'guide' && state) return setup(true)
  if (element instanceof HTMLAnchorElement) {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0) return
    event.preventDefault()
    if (element.matches('.video-tile[aria-current]')) {
      document.querySelector('.lesson-card')?.scrollIntoView()
      return
    }
    if (element.matches('.video-tile') && dirty && !confirm('Leave this lesson and discard your unsaved homework?')) return
    navigate(element.pathname + element.search + element.hash)
    if (element.hash) revealPageAnchor(true)
    return
  }
  if (busy) return
  busy = true
  if (element instanceof HTMLButtonElement) element.disabled = true
  try {
    const { action, lesson, device, replaces } = element.dataset
    hintArea = element.closest('.settings-section')?.id ?? ''
    if (action === 'homework') {
      const item = effectiveLessons().find(item => item.id === lesson && item.status === 'completed')
      if (item) editHomework(app,item)
    } else if (action === 'completed') {
      document.getElementById('assignment')!.hidden = false
      document.querySelector('textarea')?.focus()
    } else if (action === 'skipped') {
      await mark(lesson!, action)
    } else if (action === 'start') {
      startLesson(nextLesson(effectiveLessons()))
    } else if (action === 'admin') {
      const {setting,enable,member} = element.dataset
      hint = (await request<{message:string}>('admin','PUT',{setting,enabled:enable==='true',member:member || undefined})).message
      await refresh(true)
    } else if (action === 'undo' && lesson && replaces) {
      hintArea = 'progress-update'
      await undoProgress(lesson, replaces)
    } else if (action === 'enable') {
      hint = (await enableReminders()).message
      await refresh(true)
    } else if (state && localOnly(state) && (action === 'test' || action === 'disconnect')) {
      if (action === 'disconnect') {
        previewEnabled(state, false)
        hint = 'Local reminders disconnected.'
      } else {
        await previewNotification(state, await navigator.serviceWorker.ready, true)
        hint = 'Test reminder sent to this browser.'
      }
      if (!dirty) render()
    } else if (action === 'test' || action === 'disconnect') {
      const result = action === 'test' ? await request<{ message: string }>(`push/${device}/test`, 'POST')
        : await request<{ message: string }>(`push/${device}`, 'DELETE')
      hint = result.message
      await refresh(true)
    } else if (action === 'signout') {
      await drainQueue()
      if ((await readQueue()).length) throw new Error('Sync your pending lessons before signing out.')
      const response = await fetch(apiBase+'auth/logout', { method: 'POST',signal:AbortSignal.timeout(10000), headers:{'X-Study-Account':currentAccount()} })
      if (!response.ok) throw new Error('Sign-out did not finish. Try again.')
      app.replaceChildren()
      await changeBrowserAccount('')
      await clearDeviceData().catch(() => {})
      selectAccount('')
      state = undefined
      receipt = undefined
      queue = []
      dirty = false
      await refresh(true)
    } else if (action === 'retry') {
      await refresh()
    }
    if (dirty) showHint(hint)
  } catch (cause) {
    showHint(cause instanceof Error ? cause.message : 'Try again in a moment.')
  } finally {
    busy = false
    if (element instanceof HTMLButtonElement) element.disabled = false
  }
})

app.addEventListener('keydown', event => {
  const control = (event.target as HTMLElement).closest<HTMLElement>('[data-activity-date]')
  const delta = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 }[event.key]
  if (!state || !control || delta === undefined) return
  event.preventDefault()
  const panel = control.closest<HTMLElement>('#study-activity')!
  const selected = shiftDate(control.dataset.activityDate!, delta)
  const selector = `[data-activity-date="${selected}"]`
  if (!panel.querySelector(selector)) return
  activityDate = selected
  updateActivity(panel, selector)
})

app.addEventListener('input', event => {
  const field = event.target as HTMLInputElement
  if (field.name === 'confirm') {
    field.form!.querySelector<HTMLButtonElement>('[type=submit]')!.disabled = !field.checked
    return
  }
  if (field.name === 'none') field.form!.querySelector('textarea')!.disabled = field.checked
  if (field.closest('.homework-editor')) return
  if (field.form?.matches('#setup, #schedule')) updateSchedule(field.form)
  if (field.form?.id === 'setup') return
  if (field.closest('form')) dirty = true
})

app.addEventListener('submit', async event => {
  const form = event.target as HTMLFormElement
  const {kind,id,revision} = form.dataset
  if (!kind && !['schedule','assessment'].includes(form.id)) return
  event.preventDefault()
  if (busy) return
  busy = true
  const button = form.querySelector<HTMLButtonElement>('button[type=submit]')!
  button.disabled = true
  const data = new FormData(form)
  hintArea = form.id === 'schedule' ? 'schedule' : ''
  try {
    if (kind && id) {
      const note = data.has('none') ? null : String(data.get('homework') ?? '').trim()
      if (kind !== 'confirm' && note !== null && !validHomework(note)) throw new Error('Enter up to 1,000 characters or choose No homework assigned.')
      if (kind === 'completed') { await mark(id,'completed',note); return }
      if (!revision || (kind === 'confirm' && !data.has('confirm'))) return
      const current = effectiveLessons().find(lesson => lesson.id === id)
      if (!current || (current.revision ?? current.action_id) !== revision) throw new Error('This homework changed. Reload to review the latest version.')
      if (kind === 'edit' && note === current.homework) {
        form.closest('dialog')?.close()
        return
      }
      const actionId = crypto.randomUUID()
      await enqueue({id:actionId, lessonId:id, replaces:revision, happenedAt:Date.now(),
        ...(kind === 'confirm' ? {status:'confirm'} : {status:'edit',homework:note})})
      queue = await readQueue()
      dirty = false
      form.closest('dialog')?.close()
      void registration?.then(reg => reg && requestBackgroundSync(reg)).catch(() => {})
      hintArea = view() === 'progress' ? 'progress-update' : ''
      hint = ''
      await refresh(true)
      if (!state || (receipt?.action.id === actionId && receipt.outcome !== 'saved')) return
      if (kind === 'confirm') startLesson(nextLesson(effectiveLessons()))
      else if (view() === 'progress') document.getElementById(`video-${id}`)?.focus({preventScroll:true})
      else if (view() === 'today') window.scrollTo(0,0)
      return
    } else if (form.id === 'schedule') {
      const settings = readSchedule(form, state!.settings)
      await saveSchedule(settings)
      afterScheduleSave(false)
      return
    } else {
      const answers = questions.map((_,i)=>Number(data.get('q'+i)))
      const result = await request<{passed:boolean;missed:number[]}>('assessment','POST',{answers})
      if (!result.passed) {
        const units = [1,1,3,4,6,7,8,10,11,12]
        const review = [...new Set(result.missed.map(i=>units[i]))]
        throw new Error(`${10-result.missed.length}/10. Review questions ${result.missed.map(i=>i+1).join(', ')}. Revisit Lektion ${review.join(', ')} in Progress and try again.`)
      }
      hint = 'A1.1 passed. Welcome to A1.2!'
      localStorage.setItem(activeKey(), nextLesson(effectiveLessons())!.id)
    }
    dirty = false
    await refresh(true)
  } catch (cause) {
    form.querySelector('.status')!.textContent = cause instanceof Error ? cause.message : 'Try again in a moment.'
  } finally {
    busy = false
    button.disabled = false
  }
})

window.addEventListener('popstate', () => { dirty = false; hint = ''; hintArea = ''; render() })
window.addEventListener('online', () => void refresh())
window.addEventListener('offline', () => { online = false; updateConnectionStatus() })
window.addEventListener('pageshow', event => { if (event.persisted) { checkOtherTab(); void refresh() } })
window.addEventListener('focus', () => void refresh())
let visibleTimer: number | undefined
function monitorDate() {
  window.clearTimeout(visibleTimer)
  if (document.visibilityState !== 'visible') return
  visibleTimer = window.setTimeout(() => {
    if (state && date() !== lastStudyDate && !dirty) render()
    monitorDate()
  }, minute - (Date.now() % minute) + 100)
}
document.addEventListener('visibilitychange', () => {
  monitorDate()
  if (document.visibilityState === 'visible') void refresh()
})
// Preview reminders never leave this browser or register a push subscription.
window.setInterval(async () => {
  if (!state || !localOnly(state) || !scheduled(state) || !connected(state, currentDevice, currentDevice)) return
  const reg = await registration
  if (state && reg) await previewNotification({...state, lessons:effectiveLessons()}, reg).catch(() => {})
}, 30_000)
monitorDate()
void refresh().then(() => revealPageAnchor())
