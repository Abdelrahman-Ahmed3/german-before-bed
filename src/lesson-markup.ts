import type { Lesson } from '../shared/study.ts'

export const escape = (value: string) => value.replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character]!)

export const title = (value: string) => value.split(/\s*\|\s*/)
  .map(part => `<bdi dir="auto">${escape(part).replace(/\b(Deutsch|German|Lektion|Lesson|Teil|Part) (?=A\d|\d)/gi, '$1\u00a0')}</bdi>`)
  .join('<wbr> <span class="title-divider">|</span> ')

export const clipUrl = (lesson: Lesson) => `https://www.youtube.com/watch?v=${encodeURIComponent(lesson.video_id)}`
