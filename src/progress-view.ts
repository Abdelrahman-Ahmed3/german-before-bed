import { homeworkHistory, pendingHomework } from './course.ts'
import { activityPeriod, activityWeeks, completedByDate, minimumStudyDates, paceWindowDays, plannedFinish, playlistForecast, weekStart } from '../shared/progress.ts'
import { dateLabel, shiftDate, weekdays, weekOrder } from '../shared/study.ts'
import type { Lesson, StudyState } from '../shared/study.ts'
import { clipUrl, escape, title } from './lesson-markup.ts'

type Course = StudyState['courses'][number]
const shortDate = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' })
const month = new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone: 'UTC' })
const paceNumber = new Intl.NumberFormat('en', { maximumFractionDigits: 1 })
const plural = (count: number, unit: string) => `${count} ${unit}${count === 1 ? '' : 's'}`
const lessonAnchor = (lesson: Lesson) => `video-${lesson.id}`
const labels = { completed: 'Done', skipped: 'Skipped', next: 'Next', upcoming: 'Upcoming' }
const activityLabels = weekOrder.map(day => weekdays[day].slice(0,3))
const activityPreviewLimit = 3

function activityLessonLinks(lessons: Lesson[], className: string) {
  return `<ul class="${className}">${lessons.map(lesson => `<li>
    <a href="#${escape(lessonAnchor(lesson))}" data-local class="activity-lesson" title="${escape(lesson.title)}"><span>${title(lesson.title)}</span></a>
  </li>`).join('')}</ul>`
}

function lessonState(lesson: Lesson, nextId: string | undefined) {
  return lesson.status ?? (lesson.id === nextId ? 'next' : 'upcoming')
}

export function playlistItems(course: Course, lessons: Lesson[]) {
  return lessons.filter(lesson => lesson.course_id === course.id && (lesson.available || lesson.status))
}

export function playlistMap(course: Course, lessons: Lesson[], nextId: string | undefined, playing?: string, blocked = false) {
  const items = playlistItems(course, lessons).filter(lesson => lesson.available)
  if (!items.length) return ''
  const done = items.filter(lesson => lesson.status === 'completed').length
  const skipped = items.filter(lesson => lesson.status === 'skipped').length
  return `<section class="playlist-map" aria-labelledby="playlist-map-title">
    <header class="playlist-head"><div><h2 id="playlist-map-title">${escape(course.label)} playlist</h2>
      <p>${done} done${skipped ? `, ${skipped} skipped` : ''} · ${items.length} videos</p></div>
      <a href="/?view=progress" data-local class="text-link">View progress</a></header>
    <ol class="video-tiles">${items.map((lesson, index) => {
      const status = lessonState(lesson, nextId)
      const playable = lesson.status === 'completed' || (!blocked && status !== 'upcoming')
      const current = playing === lesson.id
      const action = current ? 'Selected' : !playable ? 'Locked' : lesson.status ? 'Replay' : 'Play'
      const description = escape(`${action} video ${index + 1}, ${labels[status]}: ${lesson.title}`)
      const attrs = `class="video-tile is-${status}" title="${description}" aria-label="${description}"`
      return playable
        ? `<li><a href="/?play=${encodeURIComponent(lesson.video_id)}" data-local ${attrs}${current ? ' aria-current="true"' : ''}><span>${index+1}</span></a></li>`
        : `<li><button type="button" disabled ${attrs}>${index+1}</button></li>`
    }).join('')}</ol>
    <p class="playlist-help">${blocked ? 'Finish the pending homework or review to continue.' : 'Replay earlier videos without changing progress. Use Skip this lesson to move ahead.'}</p>
    <ul class="tile-key" aria-label="Playlist status key">${Object.entries(labels).map(([status, label]) =>
      `<li><i class="video-tile is-${status}" aria-hidden="true"></i>${label}</li>`).join('')}</ul>
  </section>`
}

export function pacePanel(course: Course, saved: Lesson[], today: string, days: number, compact = false) {
  const forecast = playlistForecast(playlistItems(course, saved), today)
  let content: string
  if (forecast.status === 'finished') {
    content = '<p class="pace-main">Playlist finished</p>'
  } else if (forecast.status === 'learning') {
    const studied = saved.some(lesson => lesson.status === 'completed' && lesson.study_date === today)
    const finish = plannedFinish(studied ? shiftDate(today, 1) : today, forecast.remaining, days)
    content = `${finish ? `<p class="pace-label">Planned finish</p>
      <p class="pace-main"><time datetime="${finish}">${shortDate.format(new Date(finish))}</time></p>
      <p class="pace-note">At one video per study day.</p>` : ''}
      <p class="pace-remaining">${plural(forecast.remaining, 'video')} left</p>
      <div class="pace-readiness" aria-hidden="true">${Array.from({ length: minimumStudyDates }, (_, index) =>
        `<span${index < forecast.studyDates ? ' class="ready"' : ''}></span>`).join('')}</div>
      <p class="pace-note">${forecast.studyDates} of ${minimumStudyDates} study days toward a pace estimate${compact ? '.' : ` in the last ${paceWindowDays} days.`}</p>`
  } else {
    const week = weekStart(forecast.finish)
    content = `<p class="pace-label">Estimated finish</p>
      <p class="pace-main">Week of <time datetime="${week}">${shortDate.format(new Date(week))}</time></p>
      <div class="pace-stats">
        <span><strong>${paceNumber.format(forecast.perWeek)}</strong> lessons per week</span>
        <span><strong>${forecast.remaining}</strong> left</span>
      </div>
      <p class="pace-note">${forecast.observedDays < paceWindowDays ? 'Early estimate' : 'Recent pace'} · ${plural(forecast.observedDays, 'day')} of history</p>`
  }
  return `<section class="pace-panel" aria-labelledby="pace-title">
    <h2 id="pace-title" tabindex="-1">${escape(course.label)} pace</h2>${content}
    ${compact ? '<a href="/?view=progress#pace-title" data-local class="text-link">View pace</a>' : ''}</section>`
}

export function activityContent(saved: Lesson[], today: string, requestedPage: number, picked: string) {
  const dates = completedByDate(saved, today)
  const period = activityPeriod(dates, today, requestedPage)
  const { start, end, page, lastPage } = period
  const inPeriod = (date: string) => date >= start && date <= end
  const mostRecent = [...dates.keys()].filter(inPeriod).sort().at(-1)
  const selected = inPeriod(picked) ? picked : mostRecent ?? end
  const recorded = dates.get(selected) ?? []
  const extra = recorded.slice(activityPreviewLimit)
  const columns = Array.from({ length: activityWeeks }, (_, week) => {
    const first = shiftDate(start, week * 7)
    const last = shiftDate(first, 6)
    const monthDate = first.slice(0, 7) === last.slice(0, 7) ? first : last
    const monthLabel = week === 0 || monthDate.slice(0, 7) !== shiftDate(first, -1).slice(0, 7)
      ? month.format(new Date(monthDate)) : ''
    const days = Array.from({ length: 7 }, (_, day) => {
      const date = shiftDate(first, day)
      if (date > end) return '<span class="activity-blank" aria-hidden="true"></span>'
      const count = dates.get(date)?.length ?? 0
      const active = date === selected
      const description = escape(`${dateLabel(date)}, ${plural(count, 'lesson')} done`)
      return `<button type="button" class="activity-cell level-${Math.min(count, 4)}" data-activity-date="${date}"
        title="${description}" aria-label="${description}" aria-pressed="${active}" tabindex="${active ? 0 : -1}"${date === today ? ' aria-current="date"' : ''}></button>`
    }).join('')
    return `<div class="activity-week"><span class="activity-month" aria-hidden="true">${monthLabel}</span>${days}</div>`
  }).join('')
  return `<header class="activity-head"><div><h2 id="activity-title">Study activity</h2>
    <p>${shortDate.formatRange(new Date(start), new Date(end))}</p></div>
    <div class="activity-pager" aria-label="Activity history">
      <button type="button" data-activity-page="${page + 1}" aria-label="Previous ${activityWeeks} weeks"${page >= lastPage ? ' disabled' : ''}>‹</button>
      <button type="button" data-activity-page="${page - 1}" aria-label="Next ${activityWeeks} weeks"${page === 0 ? ' disabled' : ''}>›</button>
    </div></header>
    <div class="activity-body">
      <div class="activity-visual">
        <div class="activity-scroll" role="group" aria-label="Completed lessons by study date" aria-describedby="activity-keys">
          <span class="sr-only" id="activity-keys">Use the arrow keys to move between dates.</span>
          <div class="activity-chart"><div class="activity-week activity-axis" aria-hidden="true">
            <span></span>${activityLabels.map(label => `<span>${label}</span>`).join('')}</div>${columns}</div>
        </div>
        <ul class="activity-key" aria-label="Lessons completed per day">
          ${Array.from({ length: 5 }, (_, level) => `<li><i class="level-${level}" aria-hidden="true"></i>${level === 4 ? '4+' : level}</li>`).join('')}
          <li class="activity-key-label">lessons per day</li>
        </ul>
      </div>
      <div class="activity-details" aria-live="polite">
        <h3><time datetime="${selected}">${dateLabel(selected)}</time></h3>
        <p>${recorded.length ? plural(recorded.length, 'lesson') + ' done' : 'No lessons completed.'}</p>
        ${recorded.length ? activityLessonLinks(recorded.slice(0, activityPreviewLimit), 'activity-preview') : ''}
        ${extra.length ? `<details class="activity-more">
          <summary><span class="activity-show-more">Show ${extra.length} more</span><span class="activity-show-fewer">Show fewer</span></summary>
          <div class="activity-overflow" role="region" aria-label="More completed lessons" tabindex="0">${activityLessonLinks(extra, 'activity-extra')}</div>
        </details>` : ''}
      </div>
    </div>`
}

export function playlistList(course: Course, lessons: Lesson[], nextId: string | undefined) {
  const items = playlistItems(course, lessons)
  const locked = pendingHomework(lessons).length > 0
  const anchor = `playlist-${escape(course.id)}`
  return `<section class="playlist-list" aria-labelledby="${anchor}">
    <h2 id="${anchor}">${escape(course.label)} videos <span>${items.length}</span></h2>
    ${items.length ? `<ol>${items.map((lesson, index) => {
      const status = lessonState(lesson, nextId)
      return `<li id="${escape(lessonAnchor(lesson))}" tabindex="-1">
        <span class="list-number" aria-label="Video ${index + 1}">${index + 1}</span>
        <div class="list-title">${locked && lesson.status !== 'completed'
          ? `${title(lesson.title)}${lesson.id === nextId ? '<small><a href="/" data-local>Finish homework to start this lesson</a></small>' : ''}`
          : `<a href="${clipUrl(lesson)}" target="_blank" rel="noopener noreferrer">${title(lesson.title)}</a>`}
          ${lesson.available ? '' : '<small>Removed from playlist</small>'}${homeworkHistory(lesson)}</div>
        <div class="list-progress">
          <div class="list-status"><span class="lesson-status is-${status}">${labels[status]}</span>
            ${lesson.study_date ? `<time datetime="${lesson.study_date}">${shortDate.format(new Date(lesson.study_date))}</time>` : ''}</div>
          ${lesson.status && lesson.action_id ? `<button type="button" class="quiet undo-button" data-action="undo"
            data-lesson="${escape(lesson.id)}" data-replaces="${escape(lesson.action_id)}"
            aria-label="Undo ${lesson.status === 'completed' ? 'completion' : 'skip'} for ${escape(course.label)} video ${index + 1}">Undo</button>` : ''}
        </div>
      </li>`
    }).join('')}</ol>` : '<p>This playlist has no available videos.</p>'}
  </section>`
}
