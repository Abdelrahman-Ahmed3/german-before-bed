import { clockLabel, defaultZone, followsFirst, validZone, weekdays, weekOrder, type Settings, type StudyState } from '../shared/study.ts'
import { escape } from './lesson-markup.ts'

const guideKey = (account: string) => 'study-setup:v2:' + account

export function needsGuide(state: StudyState, search: URLSearchParams) {
  return (search.get('view') ?? 'today') === 'today' && !search.has('lesson')
    && !state.setupComplete && !state.passed && state.lessons.some(item => item.available)
    && !state.lessons.some(item => item.status || item.undone_at)
    && !localStorage.getItem(guideKey(state.account))
}

function detectedZone() {
  const local = Intl.DateTimeFormat().resolvedOptions().timeZone
  return validZone(local) ? local : undefined
}

function countLabel(count: number) {
  return count ? `${count} ${count === 1 ? 'day' : 'days'} a week` : 'Study whenever you like'
}

const timeField = (name: keyof Settings, label: string, value: string) =>
  `<label class="time-field">${label}<input type="time" name="${name}" value="${escape(value)}" autocomplete="off" required></label>`

export function studyFields(settings: Settings) {
  const detected = detectedZone()
  const zone = settings.time_zone ?? defaultZone
  const zones = [...new Set([zone, detected, 'UTC', ...Intl.supportedValuesOf('timeZone')])].filter((item): item is string => !!item).sort()
  const chosen = weekOrder.filter(day => settings.study_days & (1 << day))
  const late = settings.cutoff !== '00:00'
  return `<fieldset class="days"><legend>Study days</legend>
    <div class="day-options">${weekOrder.map(day => `<label>
      <input type="checkbox" name="study_days" value="${day}" aria-label="${weekdays[day]}" ${chosen.includes(day) ? 'checked' : ''}>
      <span aria-hidden="true" title="${weekdays[day]}">${weekdays[day].slice(0, 3)}</span>
      </label>`).join('')}</div>
    <output class="day-count">${countLabel(chosen.length)}</output></fieldset>
    <label class="zone-choice">Time zone
      <select name="time_zone">${zones.map(item => `<option value="${escape(item)}" ${item === zone ? 'selected' : ''}>${escape(item.replaceAll('_',' '))}${item === detected ? ' (detected)' : ''}</option>`).join('')}</select>
    </label>
    <div class="late-study">
      <label class="toggle">
        <input type="checkbox" name="late_study" ${late ? 'checked' : ''}>
        <span>I study after midnight</span><small>Optional</small>
      </label>
      <div data-late-hours ${late ? '' : 'hidden'}>
        ${timeField('cutoff', 'Bedtime cutoff', late ? settings.cutoff : '02:00')}
        <p class="schedule-help" aria-live="polite"></p>
      </div>
    </div>`
}

export function reminderFields(settings: Settings) {
  return `<div class="reminder-fields">
    <label class="toggle"><input type="checkbox" name="first_enabled" ${settings.first_enabled ? 'checked' : ''}>Remind me on study days</label>
    <div data-times>
      ${timeField('first_time', 'Lesson reminder', settings.first_time)}
      <label class="toggle"><input type="checkbox" name="follow_enabled" ${settings.follow_enabled ? 'checked' : ''}>One follow-up if I haven’t finished</label>
      ${timeField('follow_time', 'Follow-up time', settings.follow_time)}
      <p class="schedule-help">After saving, turn on browser notifications for your desktop, phone or both. No app download needed.</p>
    </div>
    <p class="schedule-help" data-no-days hidden>Choose a study day to schedule reminders.</p>
  </div>`
}

export function updateSchedule(form: HTMLFormElement) {
  const late = form.querySelector<HTMLInputElement>('[name=late_study]')!.checked
  const hours = form.querySelector<HTMLElement>('[data-late-hours]')!
  const cutoff = hours.querySelector('input')!
  hours.hidden = !late
  cutoff.disabled = !late
  cutoff.setCustomValidity(late && cutoff.value === '00:00'
    ? 'Pick a time after midnight or uncheck “I study after midnight”.' : '')
  const help = hours.querySelector('p')!
  const message = late && cutoff.value && cutoff.validity.valid
    ? `Lessons before ${clockLabel(cutoff.value)} count toward the previous day.` : ''
  if (help.textContent !== message) help.textContent = message
  const count = form.querySelectorAll('[name=study_days]:checked').length
  form.querySelector('output')!.textContent = countLabel(count)
  const first = form.querySelector<HTMLInputElement>('[name=first_enabled]')!
  first.disabled = !count
  const enabled = !!count && first.checked
  form.querySelector<HTMLElement>('[data-no-days]')!.hidden = !!count
  form.querySelector<HTMLElement>('[data-times]')!.hidden = !enabled
  const follow = form.querySelector<HTMLInputElement>('[name=follow_enabled]')!
  const followTime = form.querySelector<HTMLInputElement>('[name=follow_time]')!
  followTime.closest('label')!.hidden = !follow.checked
  followTime.disabled = !enabled || !follow.checked
  form.querySelector<HTMLInputElement>('[name=first_time]')!.disabled = !enabled
}

export function readSchedule(form: HTMLFormElement, previous: Settings): Settings {
  const data = new FormData(form)
  const first = data.has('first_enabled')
  const settings = {
    study_days: data.getAll('study_days').reduce<number>((mask, day) => mask | (1 << Number(day)), 0),
    time_zone: String(data.get('time_zone')), cutoff: data.has('late_study') ? String(data.get('cutoff')) : '00:00',
    first_enabled: first, follow_enabled: first && data.has('follow_enabled'),
    first_time: String(data.get('first_time') ?? previous.first_time),
    follow_time: String(data.get('follow_time') ?? previous.follow_time),
  }
  if (settings.follow_enabled && !followsFirst(settings)) {
    form.querySelector<HTMLInputElement>('[name=follow_time]')!.focus()
    throw new Error(settings.cutoff === '00:00'
      ? 'Choose a follow-up after the reminder and before midnight. For later times, turn on “I study after midnight”.'
      : `Choose a follow-up after the reminder and before your ${clockLabel(settings.cutoff)} cutoff.`)
  }
  return settings
}

export function openGuide(parent: HTMLElement, state: StudyState, save: (value: Settings) => Promise<void>, replay = false) {
  const settings = { ...state.settings }
  if (!replay) {
    settings.time_zone = detectedZone() ?? settings.time_zone
    // Older, untouched profiles were created with a 2 AM default.
    if (settings.cutoff === '02:00') settings.cutoff = '00:00'
  }
  const dialog = document.createElement('dialog')
  dialog.className = 'guide'
  dialog.setAttribute('aria-labelledby', 'guide-heading')
  dialog.innerHTML = `<form id="setup" novalidate>
    <div class="guide-top"><span></span>
      <button class="quiet" type="button" data-close>${replay ? 'Cancel' : 'Skip for now'}</button></div>
    <h2 id="guide-heading" tabindex="-1" autofocus></h2>
    <section>${studyFields(settings)}</section>
    <section hidden><p class="guide-summary"></p>${reminderFields(settings)}</section>
    <p class="status" role="alert"></p>
    <div class="guide-actions">
      <button class="quiet" type="button" data-back>Back</button>
      <button class="button primary" type="submit"></button>
    </div></form>`
  parent.append(dialog)
  const form = dialog.querySelector('form')!
  const steps = form.querySelectorAll('section')
  const heading = form.querySelector('h2')!
  const submit = form.querySelector<HTMLButtonElement>('[type=submit]')!
  const back = form.querySelector<HTMLButtonElement>('[data-back]')!
  const close = form.querySelector<HTMLButtonElement>('[data-close]')!
  const status = form.querySelector('.status')!
  const controls = form.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>('button, input, select')
  function show(step: number) {
    status.textContent = ''
    steps.forEach((section, index) => section.hidden = index !== step)
    back.hidden = !step
    heading.textContent = step ? 'Want a reminder?' : 'When can you study?'
    form.querySelector('.guide-top span')!.textContent = `Step ${step + 1} of 2`
    submit.textContent = step ? 'Save schedule' : 'Next'
    if (step) {
      const data = new FormData(form)
      const days = data.getAll('study_days').map(day => weekdays[Number(day)].slice(0, 3))
      form.querySelector('.guide-summary')!.textContent = [days.join(', ') || 'No fixed days', String(data.get('time_zone')).replaceAll('_',' ')].join(' • ')
    }
    updateSchedule(form)
    dialog.scrollTop = 0
    heading.focus()
  }
  function dismiss() {
    if (!replay) localStorage.setItem(guideKey(state.account), 'skipped')
    dialog.close()
    dialog.remove()
    if (!replay) parent.querySelector('main')?.focus({ preventScroll: true })
  }
  close.onclick = dismiss
  dialog.oncancel = event => { event.preventDefault(); if (!close.disabled) dismiss() }
  back.onclick = () => show(0)
  form.onsubmit = async event => {
    event.preventDefault()
    if (submit.disabled) return
    const step = steps[0].hidden ? 1 : 0
    for (const input of steps[step].querySelectorAll('input')) if (!input.reportValidity()) return
    if (!step) return show(1)
    try {
      const value = readSchedule(form, settings)
      status.textContent = 'Saving…'
      for (const control of controls) control.disabled = true
      await save(value)
    } catch (error) {
      for (const control of controls) control.disabled = false
      updateSchedule(form)
      status.textContent = error instanceof Error ? error.message : 'Could not save. Try again.'
    }
  }
  show(0)
  dialog.showModal()
}
