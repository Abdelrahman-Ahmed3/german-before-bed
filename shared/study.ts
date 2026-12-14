export const defaultZone = 'Africa/Cairo'
export const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
// Keep the stored Sunday-based bitmask independent of presentation order.
export const weekOrder = [1, 2, 3, 4, 5, 6, 0]
export const initialPlaylist = 'PL_Lje8xtkLIrDBN78pbFG5r1xFOIHXIBj'
export const pushDevices = ['phone', 'desktop'] as const
export type PushDevice = typeof pushDevices[number]

export interface Settings {
  study_days: number
  time_zone: string
  cutoff: string
  first_time: string
  follow_time: string
  first_enabled: boolean
  follow_enabled: boolean
}

export interface Lesson {
  id: string
  video_id: string
  title: string
  course_id: string
  position: number
  available: number
  status: 'completed' | 'skipped' | null
  study_date: string | null
  happened_at: number | null
  action_id: string | null
  undone_at: number | null
  homework?: string | null
  confirmed?: number
  revision?: string | null
}

export type StudyAction = {
  id: string
  lessonId: string
  happenedAt: number
} & (
  { status: 'completed'; homework: string | null }
  | { status: 'skipped' }
  | { status: 'confirm'; replaces: string }
  | { status: 'edit'; replaces: string; homework: string | null }
  | { status: 'undo'; replaces: string }
)

export interface Delivery {
  device: PushDevice
  kind: 'first' | 'follow' | 'test'
  status: 'sending' | 'sent' | 'retry' | 'failed' | 'expired'
  updated_at: number
}

export interface StudyState {
  settings: Settings
  setupComplete: boolean
  courses: { id: string; label: string }[]
  lessons: Lesson[]
  vapidKey: string | null
  destinations: PushDevice[]
  deliveries: Delivery[]
  account: string
  passed: boolean
  admin?: { signup: number; tests: number; members: {account: string; suspended: number}[] }
  preview: boolean
}

const clocks = new Map<string, Intl.DateTimeFormat>()
function formatter(timeZone: string) {
  let value = clocks.get(timeZone)
  if (!value) {
    value = new Intl.DateTimeFormat('en-GB', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    })
    if (clocks.size >= 64) clocks.clear()
    clocks.set(timeZone, value)
  }
  return value
}

export function validZone(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 80 || !/^[A-Za-z][A-Za-z0-9_+\-/]*$/.test(value)) return false
  try { formatter(value); return true } catch { return false }
}

export const zoneLabel = (zone = defaultZone) => zone.replaceAll('_', ' ').split('/').at(-1)!

// Order times from the study day's start, including a follow-up after midnight.
export function followsFirst({first_time, follow_time, cutoff}: Settings) {
  if ((first_time < cutoff) !== (follow_time < cutoff)) return follow_time < cutoff
  return follow_time > first_time
}
const monthDay = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'long', timeZone: 'UTC',
})
const shortDay = new Intl.DateTimeFormat('en-GB', {
  weekday: 'long', timeZone: 'UTC',
})
const clock = new Intl.DateTimeFormat('en', {
  hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'UTC',
})

export const minute = 60_000
const dayLength = 24 * 60 * minute
const dateKey = (utc: number) => new Date(utc).toISOString().slice(0, 10)
export const shiftDate = (key: string, days: number) => dateKey(Date.parse(key) + days * dayLength)
export const daysBetween = (first: string, last: string) => (Date.parse(last) - Date.parse(first)) / dayLength
export const previousDate = (key: string) => shiftDate(key, -1)
export const weekdayLabel = (key: string) => shortDay.format(new Date(key))
export const dateLabel = (key: string) => `${weekdayLabel(key)}, ${monthDay.format(new Date(key))}`
export const clockLabel = (time: string) => clock.format(new Date(`2000-01-01T${time}Z`))
export const validTime = (value: unknown): value is string =>
  typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)
export const localDay = (key: string) => new Date(key).getUTCDay()
export const enabledOn = (mask: number, key: string) => Boolean(mask & (1 << localDay(key)))

export function localClock(instant: number, timeZone = defaultZone) {
  const parts = Object.fromEntries(formatter(timeZone).formatToParts(instant).map(part => [part.type, part.value]))
  const date = `${parts.year}-${parts.month}-${parts.day}`
  const time = `${parts.hour}:${parts.minute}`
  return { date, time, wall: Date.parse(`${date}T${time}:00Z`) }
}

export function studyDate(instant: number, cutoff: string, timeZone = defaultZone) {
  const local = localClock(instant, timeZone)
  return local.time < cutoff ? previousDate(local.date) : local.date
}

export const nextLesson = (lessons: Lesson[]) => lessons.find(lesson => lesson.available && !lesson.status)

export function completionOn(lessons: Lesson[], date: string) {
  return lessons.filter(lesson => lesson.status === 'completed' && lesson.study_date === date)
    .sort((a, b) => (b.happened_at ?? 0) - (a.happened_at ?? 0))[0]
}

export const freshness = 5 * minute
export interface Occurrence {
  id: string
  date: string
  kind: 'first' | 'follow'
  dueAt: number
}

// Compare recent UTC minutes with the learner's wall clock. A spring-forward
// gap fires at the first valid minute, and both fall-back copies share one ID.
export function dueReminders(settings: Settings, now: number): Occurrence[] {
  if (!settings.first_enabled || !settings.study_days) return []
  const slots = [
    { kind: 'first', time: settings.first_time, enabled: settings.first_enabled },
    { kind: 'follow', time: settings.follow_time, enabled: settings.follow_enabled && followsFirst(settings) },
  ] as const
  const current = Math.floor(now / minute) * minute
  const due = new Map<string, Occurrence>()
  let previous = localClock(current - freshness, settings.time_zone)
  for (let tick = current - freshness + minute; tick <= current; tick += minute) {
    const local = localClock(tick, settings.time_zone)
    for (const slot of slots) {
      const nominalDay = local.wall - previous.wall > minute && slot.time > previous.time
        ? previous.date : local.date
      const nominal = Date.parse(`${nominalDay}T${slot.time}:00Z`)
      const crossed = nominal > previous.wall && nominal <= local.wall
      if (!slot.enabled || (local.time !== slot.time && !crossed)) continue
      const date = slot.time < settings.cutoff ? previousDate(nominalDay) : nominalDay
      if (!enabledOn(settings.study_days, date)) continue
      const id = `${date}:${slot.kind}`
      if (!due.has(id)) due.set(id, { id, date, kind: slot.kind, dueAt: tick })
    }
    previous = local
  }
  return [...due.values()]
}

export const secondPlaylist = 'PL_Lje8xtkLIqeaHwE43KXKy9BMPyuCa5m'
export function validHomework(text: unknown): text is string {
  return typeof text === 'string' && text.length <= 1000 && /[\p{L}\p{N}\p{S}\p{P}]/u.test(text)
    && !/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\p{Cs}]/u.test(text)
}
