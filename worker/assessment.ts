import { questions } from '../shared/assessment.ts'
import { secondPlaylist } from '../shared/study.ts'
import { nextLessonSql, exact } from './store.ts'

const key = [1,0,2,1,0,2,1,0,1,2]
export async function assess(db: D1Database, account: string, value: unknown) {
  const answers = (value as {answers?:unknown} | null)?.answers
  if (!exact(value,['answers']) || !Array.isArray(answers) || answers.length !== questions.length ||
    !answers.every(a => Number.isInteger(a) && a >= 0 && a < 3)) return null
  const ready = await db.prepare(`SELECT 1 FROM (${nextLessonSql}) WHERE course_id = ? AND NOT EXISTS
    (SELECT 1 FROM progress WHERE account = ? AND homework IS NOT NULL AND confirmed = 0)`)
    .bind(account,secondPlaylist,account).first()
  if (!ready) return null
  const missed = key.flatMap((answer,i) => answers[i] === answer ? [] : [i])
  const passed = missed.length <= 2
  if (passed) await db.prepare('UPDATE accounts SET passed = 1 WHERE account = ?').bind(account).run()
  return {passed,missed}
}
