import { daysBetween, enabledOn, localDay, shiftDate, weekOrder } from './study.ts'
import type { Lesson } from './study.ts'

export const paceWindowDays = 28
export const minimumStudyDates = 3
export const activityWeeks = 12

export const weekStart = (day: string) => shiftDate(day, -weekOrder.indexOf(localDay(day)))

// Until the learner has enough history, project one video on each selected day.
export function plannedFinish(start: string, remaining: number, days: number) {
  const week = Array.from({length: 7}, (_, i) => shiftDate(start, i)).filter(date => enabledOn(days, date))
  if (!week.length || remaining < 1) return
  const index = remaining - 1
  return shiftDate(week[index % week.length], Math.floor(index / week.length) * 7)
}

export function completedByDate(lessons: Lesson[], today: string) {
  const dates = new Map<string, Lesson[]>()
  for (const lesson of lessons) {
    const date = lesson.study_date
    if (lesson.status !== 'completed' || !date || date > today) continue
    const existing = dates.get(date)
    if (existing) existing.push(lesson)
    else dates.set(date, [lesson])
  }
  return dates
}

export function playlistForecast(lessons: Lesson[], today: string) {
  const remaining = lessons.filter(lesson => lesson.available && !lesson.status).length
  if (remaining === 0) return { status: 'finished' as const, remaining }

  const dates = completedByDate(lessons, today)
  const windowStart = shiftDate(today, 1 - paceWindowDays)
  const allDates = [...dates.keys()].sort()
  const recent = allDates.filter(day => day >= windowStart)
  if (recent.length < minimumStudyDates) {
    return { status: 'learning' as const, studyDates: recent.length, remaining }
  }

  const start = allDates[0] > windowStart ? allDates[0] : windowStart
  const observedDays = daysBetween(start, today) + 1
  const completed = recent.reduce((total, day) => total + dates.get(day)!.length, 0)
  const perWeek = (completed * 7) / observedDays
  const finish = shiftDate(today, Math.ceil((remaining * observedDays) / completed))
  return { status: 'estimated' as const, perWeek, finish, observedDays, remaining }
}

export function activityPeriod(dates: Map<string, Lesson[]>, today: string, requestedPage: number) {
  const latestWeek = weekStart(today)
  const earliest = [...dates.keys()].sort()[0]
  const daysPerPage = activityWeeks * 7
  const lastPage = earliest ? Math.floor(daysBetween(weekStart(earliest), latestWeek) / daysPerPage) : 0
  const page = Math.max(0, Math.min(requestedPage, lastPage))
  const start = shiftDate(latestWeek, -page * daysPerPage - (daysPerPage - 7))
  const end = page === 0 ? today : shiftDate(start, daysPerPage - 1)
  return { start, end, page, lastPage }
}
