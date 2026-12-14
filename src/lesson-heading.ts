import type { Lesson } from '../shared/study.ts'

// The original A1.1 uploads repeat unit numbers across languages. Key the
// study headings by video so a playlist reorder cannot rename a lesson.
const shortNames = new Map([
  ['-EElWLA7BQ4', 'Lektion 1, Teil 1'],
  ['c_W_I4zL5VQ', 'Greetings and goodbyes'],
  ['dhd8cZOAshU', 'Das Alphabet'],
  ['RGF-Ckgjqo0', 'Jobs in German'],
  ['tOjfjS3RgJY', 'Social status'],
  ['jC0ixtlkbZY', 'Numbers'],
  ['yI3_cpxetNE', 'Lektion 3, Teil 1'],
  ['ynarL7M0O3E', 'Lektion 3, Teil 2'],
  ['R-nhq9XTF1o', 'Lektion 3, Teil 3'],
  ['s8LjoxzA9dw', 'Lektion 4, Teil 1'],
  ['NJhMjdq6fNQ', 'Lektion 4, Teil 2'],
  ['Mkr2yZEEdPQ', 'Lektion 4, Teil 3'],
  ['aqdtJPbKLLc', 'Lektion 5, Teil 1'],
  ['HJKNPuR5xCk', 'Lektion 5, Teil 2'],
  ['YwqhAByfaFw', 'Lektion 5, Teil 3'],
  ['tjdgp2fBc4g', 'Lektion 6, Teil 1'],
  ['g64jFRCA5DQ', 'Lektion 6, Teil 2'],
  ['aAUXFIsrFQg', 'Lektion 6, Teil 3'],
  ['-yrvetMD3nc', 'A1 vocabulary, part 1'],
  ['4ROO6A7JIAU', 'Lektion 7, Teil 1'],
  ['rLJw_lPRSgg', 'Lektion 7, Teil 2'],
  ['2dQ6CYDNcFA', 'Lektion 8, Teil 1'],
  ['yM88p8O9SKA', 'Lektion 8, Teil 2'],
  ['M_BqygNuo_k', 'Lektion 8, Teil 3'],
  ['xENVA_Smcag', 'Lektion 9, Teil 1'],
  ['5sC-X6I0gzM', 'Lektion 9, Teil 2'],
  ['_7LvfVD4ids', 'Transport and station announcements'],
  ['RscFhO-93PM', 'Separable verbs and farewells'],
  ['IdIyQsOiQBY', 'Appointments and daily tasks'],
  ['atnxPQ_blko', 'Talking about the past'],
  ['VoBuV-sPdvw', 'Celebrations, months and birth years'],
  ['rfGi3hG0tHQ', 'Reading practice'],
  ['c4WcKrlbz2U', 'Perfekt mit sein'],
])

export function lessonHeading(lesson: Pick<Lesson, 'video_id' | 'title'>) {
  return shortNames.get(lesson.video_id) ?? lesson.title.replace(/^Lektion \d+ \| Teil \d+ \| (?=.)/, '')
}
