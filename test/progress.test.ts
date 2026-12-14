import assert from 'node:assert/strict'
import { test } from 'node:test'
import { activityPeriod, completedByDate, plannedFinish, playlistForecast, weekStart } from '../shared/progress.ts'
import type { Lesson } from '../shared/study.ts'

function lessons(statuses: Array<[Lesson['status'], string | null]>, remaining: number): Lesson[] {
  const rows = [...statuses, ...Array.from({ length: remaining }, (): [null, null] => [null, null])]
  return rows.map(([status, date], index) => ({
    id: String(index), video_id: String(index), title: `Lesson ${index + 1}`, course_id: 'a11',
    position: index, available: 1, status, study_date: date, happened_at: null, action_id: null, undone_at: null,
  }))
}

test('a planned finish counts selected days only, including the first day and partial weeks', () => {
  const monday = '2026-12-14'
  assert.equal(plannedFinish(monday, 1, 2), monday)
  assert.equal(plannedFinish(monday, 3, 2 | 8), '2026-12-21')
  assert.equal(plannedFinish(monday, 4, 8), '2027-01-06')
  assert.equal(plannedFinish(monday, 33, 127), '2027-01-15')
  assert.equal(plannedFinish(monday, 1, 0), undefined)
})

test('a forecast needs three distinct credited dates and skips only reduce remaining work', () => {
  const today = '2026-11-22'
  const sample = lessons([
    ['completed', '2026-11-09'], ['completed', '2026-11-09'],
    ['completed', '2026-11-13'], ['completed', '2026-11-13'],
    ['completed', '2026-11-13'], ['completed', '2026-11-13'],
    ['skipped', '2026-11-20'], ['completed', '2026-11-22'],
  ], 26)
  assert.deepEqual(playlistForecast(sample.slice(0, 7), today), { status: 'finished', remaining: 0 })
  assert.deepEqual(playlistForecast(sample.filter(lesson => lesson.study_date !== today), today),
    { status: 'learning', studyDates: 2, remaining: 26 })
  assert.deepEqual(playlistForecast(sample, today), {
    status: 'estimated', perWeek: 3.5, finish: '2027-01-13', observedDays: 14, remaining: 26,
  })
  assert.equal(weekStart('2027-01-13'), '2027-01-11')
  assert.equal(weekStart('2027-01-17'), '2027-01-11')
})

test('older activity remains visible while only recent completions determine the pace', () => {
  const today = '2026-11-22'
  const sample = lessons([
    ['completed', '2026-08-28'], ['completed', '2026-10-25'],
    ['completed', '2026-10-26'], ['completed', '2026-11-15'],
    ['completed', '2026-11-15'], ['completed', '2026-11-22'],
    ['completed', '2026-11-23'], ['skipped', '2026-11-22'],
  ], 4)
  assert.deepEqual(playlistForecast(sample, today), {
    status: 'estimated', perWeek: 1, finish: '2026-12-20', observedDays: 28, remaining: 4,
  })
  const dates = completedByDate(sample, today)
  assert.equal(dates.get('2026-11-15')?.length, 2)
  assert.equal(dates.get('2026-11-22')?.length, 1)
  assert.equal(dates.has('2026-11-23'), false)
  assert.deepEqual(activityPeriod(dates, today, 0), { start: '2026-08-31', end: today, page: 0, lastPage: 1 })
  assert.deepEqual(activityPeriod(dates, today, 99),
    { start: '2026-06-08', end: '2026-08-30', page: 1, lastPage: 1 })
  assert.deepEqual(playlistForecast(sample, '2027-01-01'), { status: 'learning', studyDates: 0, remaining: 4 })
})
