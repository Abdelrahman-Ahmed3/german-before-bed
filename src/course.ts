import { dateLabel, type Lesson, type StudyState } from '../shared/study.ts'
import { questions } from '../shared/assessment.ts'
import { escape } from './lesson-markup.ts'
import { lessonHeading } from './lesson-heading.ts'

export const pendingHomework = (lessons: Lesson[]) =>
  lessons.filter(lesson => lesson.status === 'completed' && lesson.homework && !lesson.confirmed)

export function assignment(lesson: Lesson, editing = false) {
  return `<form class="assignment" data-id="${escape(lesson.id)}" data-kind="${editing ? 'edit' : 'completed'}"
    data-revision="${escape(lesson.revision ?? lesson.action_id ?? '')}">
    <label>${editing ? 'Assignment' : 'Homework'}<textarea name="homework" dir="auto" maxlength="1000" required rows="3"
      placeholder="What did the teacher assign?">${escape(lesson.homework ?? '')}</textarea></label>
    <label class="toggle"><input type="checkbox" name="none">No homework assigned</label>
    <button class="button primary" type="submit">${editing ? 'Save changes' : 'Save & finish'}</button>
    <p class="status" role="status"></p></form>`
}

export function homeworkHistory(lesson: Lesson) {
  if (lesson.status !== 'completed') return ''
  return `<div class="homework-history">
    ${lesson.homework ? `<span>${lesson.confirmed ? 'Homework done' : 'Homework pending'}</span>` : ''}
    ${homeworkButton(lesson)}
  </div>`
}

export function homeworkButton(lesson: Lesson) {
  return `<button type="button" class="homework-link" data-action="homework" data-lesson="${escape(lesson.id)}"
    aria-haspopup="dialog">${lesson.homework ? 'Edit homework' : 'Add homework'}</button>`
}

export function editHomework(parent: HTMLElement, lesson: Lesson) {
  const dialog = document.createElement('dialog')
  dialog.className = 'guide homework-editor'
  dialog.setAttribute('aria-labelledby','editor-title')
  dialog.innerHTML = `<div class="guide-top"><span dir="auto">${escape(lessonHeading(lesson))}</span>
    <button type="button" class="quiet">Cancel</button></div>
    <h2 id="editor-title">${lesson.homework ? 'Edit homework' : 'Add homework'}</h2>
    <p class="schedule-help">Lesson credit stays on ${dateLabel(lesson.study_date!)}.</p>
    ${assignment(lesson,true)}`
  dialog.querySelector('button')!.onclick = () => dialog.close()
  dialog.onclose = () => dialog.remove()
  parent.append(dialog)
  dialog.showModal()
  dialog.querySelector('textarea')!.focus()
}

export function reviewHomework(lesson: Lesson, more: boolean, next?: Lesson) {
  return `<div class="homework-note">
      <div class="homework-source"><strong dir="auto">${escape(lessonHeading(lesson))}</strong>${homeworkButton(lesson)}</div>
      <p dir="auto">${escape(lesson.homework!)}</p>
    </div>
    <form class="review-homework" data-kind="confirm" data-id="${escape(lesson.id)}"
      data-revision="${escape(lesson.revision ?? lesson.action_id!)}">
      <label class="toggle"><input type="checkbox" name="confirm" required>I’ve finished this homework</label>
      <button type="submit" class="button primary" disabled>${more ? 'Review next assignment' : next ? 'Start next lesson' : 'Finish homework'}</button>
      <p class="status" role="status"></p>
    </form>`
}

export function assessment() {
  return `<article class="quiet-card"><h1>A1.1 review</h1>
   <p>Get 8 of 10 right to start A1.2. You can try again.</p>
   <form id="assessment">${questions.map(([question,...answers],i) =>
    `<fieldset><legend>${i+1}. ${escape(question)}</legend>${answers.map((answer,j) =>
      `<label><input type="radio" name="q${i}" value="${j}" required> ${escape(answer)}</label>`).join('')}</fieldset>`).join('')}
   <button type="submit" class="button primary">Check answers</button><p class="status" role="status"></p></form></article>`
}

export const memberLabel = (account: string) => 'Learner ' + escape(account.slice(0,8).toUpperCase())

export function adminPanel(admin: StudyState['admin']) {
  if (!admin) return ''
  const control = (label:string,setting:string,enabled:number,member='') =>
    `<button class="quiet" data-action="admin" data-setting="${setting}" data-enable="${!enabled}" data-member="${escape(member)}">${label}</button>`
  return `<section class="settings-section" id="admin"><h2>Access</h2>
    ${control(admin.signup ? 'Pause registrations' : 'Allow registrations','signup',admin.signup)}
    ${control(admin.tests ? 'Pause test reminders' : 'Allow test reminders','tests',admin.tests)}
    ${admin.members.map(m=>`<p>${memberLabel(m.account)} ${control(m.suspended ? 'Restore' : 'Suspend','suspended',m.suspended,m.account)}</p>`).join('')}
    <p class="status" role="status"></p></section>`
}
