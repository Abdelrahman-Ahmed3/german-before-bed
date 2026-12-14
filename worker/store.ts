import { followsFirst, studyDate, validTime, validZone, validHomework, secondPlaylist } from '../shared/study.ts'
import type { Lesson, Settings, StudyAction } from '../shared/study.ts'

export const nextLessonSql = `
  SELECT l.id, l.video_id, l.title, l.course_id FROM lessons l
  JOIN courses c ON c.id = l.course_id
  WHERE l.available = 1 AND NOT EXISTS (SELECT 1 FROM progress p WHERE p.lesson_id = l.id AND p.account = ?)
  ORDER BY c.position, l.position, l.id LIMIT 1
`
export const nextFromDb = (db: D1Database, account = 'owner') =>
  db.prepare(nextLessonSql).bind(account).first<Pick<Lesson, 'id' | 'video_id' | 'title' | 'course_id'>>()

export const completedOn = (db: D1Database, date: string, account = 'owner') =>
  db.prepare("SELECT 1 FROM progress WHERE status = 'completed' AND study_date = ? AND account = ? LIMIT 1").bind(date, account)

const toggles = ['first_enabled', 'follow_enabled'] as const
const times = ['cutoff', 'first_time', 'follow_time'] as const

export async function readSettings(db: D1Database, account = 'owner'): Promise<Settings> {
  const settings = await db.prepare('SELECT * FROM settings WHERE account = ?').bind(account).first<Settings>()
  if (!settings) throw new Error('Apply the tracker database migrations.')
  const { study_days, time_zone, cutoff, first_time, follow_time } = settings
  return {
    study_days, time_zone, cutoff, first_time, follow_time,
    first_enabled: Boolean(settings.first_enabled),
    follow_enabled: Boolean(settings.follow_enabled),
  }
}

export function validSettings(value: unknown): value is Settings {
  if (!value || typeof value !== 'object') return false
  const settings = value as Settings
  return exact(value, [...times, ...toggles, 'study_days', 'time_zone']) && times.every(key => validTime(settings[key]))
    && toggles.every(key => typeof settings[key] === 'boolean')
    && validZone(settings.time_zone)
    && Number.isInteger(settings.study_days) && settings.study_days >= 0 && settings.study_days <= 127
    && (!settings.follow_enabled || (settings.first_enabled && followsFirst(settings)))
}

export async function saveSettings(db: D1Database, settings: Settings, account = 'owner') {
  await db.batch([
    db.prepare(`INSERT INTO cutoff_history(account,effective_at,cutoff,time_zone)
      SELECT account, ?, ?, ? FROM settings WHERE account = ? AND (cutoff <> ? OR time_zone <> ?)
      ON CONFLICT(account,effective_at) DO UPDATE SET cutoff = excluded.cutoff, time_zone = excluded.time_zone`)
      .bind(Date.now(), settings.cutoff, settings.time_zone, account, settings.cutoff, settings.time_zone),
    db.prepare(`UPDATE settings SET study_days = ?, time_zone = ?, cutoff = ?, setup_complete = 1,
      first_time = ?, follow_time = ?, first_enabled = ?, follow_enabled = ? WHERE account = ?`)
      .bind(settings.study_days, settings.time_zone, settings.cutoff, settings.first_time, settings.follow_time,
        Number(settings.first_enabled), Number(settings.follow_enabled), account),
  ])
}


export function exact(value: unknown, keys: string[]) {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k))
}

const validActionId = (v: unknown) => typeof v === 'string' && /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(v)

export function validAction(value: unknown): value is StudyAction {
  if (!value || typeof value !== 'object') return false
  const a = value as StudyAction
  const keys = ['id','lessonId','status','happenedAt']
  if (!validActionId(a.id) || typeof a.lessonId !== 'string' || !/^[\w-]{10,100}:[\w-]{11}$/.test(a.lessonId)
      || !Number.isSafeInteger(a.happenedAt) || a.happenedAt < 0 || a.happenedAt > Date.now() + 60_000) return false
  if (a.status === 'undo' || a.status === 'edit' || a.status === 'confirm') {
    keys.push('replaces')
    if (!validActionId(a.replaces) || a.id === a.replaces) return false
  }
  if (a.status === 'completed' || a.status === 'edit') {
    keys.push('homework')
    if (a.homework !== null && !validHomework(a.homework)) return false
  }
  return ['completed','skipped','confirm','edit','undo'].includes(a.status) && exact(a, keys)
}

export async function recordAction(db: D1Database, action: StudyAction, account = 'owner') {
  const saved = { outcome: 'saved' as const }
  const stale = { outcome: 'stale' as const }
  if (!validAction(action)) return stale
  if (action.status === 'confirm' || action.status === 'edit') {
    const change = action.status === 'confirm' ? 'confirmed = 1' : 'homework = ?, confirmed = 0'
    const input = action.status === 'edit' ? [action.homework?.trim() ?? null] : []
    await db.prepare(`UPDATE progress SET ${change}, revision = ?
      WHERE account = ? AND lesson_id = ? AND status = 'completed' AND COALESCE(revision,action_id) = ?
      ${action.status === 'confirm' ? 'AND homework IS NOT NULL' : ''}`)
      .bind(...input, action.id, account, action.lessonId, action.replaces).run()
    return await db.prepare('SELECT 1 FROM progress WHERE account = ? AND lesson_id = ? AND revision = ?')
      .bind(account, action.lessonId, action.id).first() ? saved : stale
  }
  if (action.status === 'undo') {
    await db.batch([
      db.prepare(`INSERT OR IGNORE INTO progress_undos
        SELECT account, action_id, lesson_id, MAX(?, happened_at) FROM progress WHERE account = ? AND lesson_id = ? AND action_id = ?`)
        .bind(action.happenedAt, account, action.lessonId, action.replaces),
      db.prepare('DELETE FROM progress WHERE account = ? AND lesson_id = ? AND action_id = ?')
        .bind(account, action.lessonId, action.replaces),
    ])
    return await db.prepare('SELECT 1 FROM progress_undos WHERE account = ? AND action_id = ? AND lesson_id = ?')
      .bind(account, action.replaces, action.lessonId).first() ? saved : stale
  }
  // Offline completions use the schedule in effect when the lesson was finished.
  const schedule = await db.prepare(`SELECT cutoff, time_zone FROM cutoff_history
    WHERE account = ? AND effective_at <= ? ORDER BY effective_at DESC LIMIT 1`)
    .bind(account, action.happenedAt).first<Pick<Settings, 'cutoff' | 'time_zone'>>()
  if (!schedule) throw new Error('Missing schedule history.')
  const credited = studyDate(action.happenedAt, schedule.cutoff, schedule.time_zone)
  await db.prepare(`INSERT OR IGNORE INTO progress (account,lesson_id,action_id,status,happened_at,homework,study_date)
    SELECT ?, ?, ?, ?, ?, ?, ?
    WHERE ? = (SELECT id FROM (${nextLessonSql}))
      AND (? <> ? OR EXISTS(SELECT 1 FROM accounts WHERE account = ? AND passed = 1))
      AND NOT EXISTS (SELECT 1 FROM progress WHERE account = ? AND homework IS NOT NULL AND confirmed = 0)
      AND NOT EXISTS (SELECT 1 FROM progress_undos WHERE account = ? AND action_id = ?)
      AND NOT EXISTS (SELECT 1 FROM progress_undos WHERE account = ? AND lesson_id = ? AND undone_at >= ?)`)
    .bind(account, action.lessonId, action.id, action.status, action.happenedAt,
      action.status === 'completed' ? action.homework?.trim() ?? null : null,
      credited, action.lessonId, account,
      action.lessonId.split(':')[0], secondPlaylist, account, account, account, action.id, account, action.lessonId, action.happenedAt).run()
  const row = await db.prepare('SELECT lesson_id, status, study_date FROM progress WHERE account = ? AND action_id = ?')
    .bind(account, action.id).first<{ lesson_id: string; status: Lesson['status']; study_date: string }>()
  return row?.lesson_id === action.lessonId && row.status === action.status ? { ...saved, date: row.study_date } : stale
}
