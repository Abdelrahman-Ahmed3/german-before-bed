import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

export function fixture(beforeDesktop?: (sqlite: DatabaseSync) => void, beforeAccounts?: (sqlite: DatabaseSync) => void,
  beforeMinimize?: (sqlite: DatabaseSync) => void) {
  const sqlite = new DatabaseSync(':memory:')
  for (const file of ['0001_tracker', '0002_a11', '0003_pending_deliveries', '0004_desktop_reminders', '0005_progress_undo', '0006_germantoon', '0007_accounts', '0008_minimize_data', '0009_study_zone']) {
    if (file === '0007_accounts') beforeAccounts?.(sqlite)
    if (file === '0008_minimize_data') beforeMinimize?.(sqlite)
    if (file === '0004_desktop_reminders') beforeDesktop?.(sqlite)
    sqlite.exec(readFileSync(new URL(`../migrations/${file}.sql`, import.meta.url), 'utf8'))
  }
  const db = {
    prepare(sql: string) {
      const statement = sqlite.prepare(sql)
      const bound = (params: any[]) => ({
        bind: (...values: any[]) => bound(values),
        first: async (column?: string) => {
          const row = statement.get(...params)
          return column ? row?.[column] ?? null : row ?? null
        },
        all: async () => ({ results: statement.all(...params) }),
        run: async () => statement.columns().length ? { results: statement.all(...params) } : { meta: statement.run(...params) },
      })
      return bound([])
    },
    async batch(statements: { run(): Promise<unknown> }[]) {
      sqlite.exec('BEGIN')
      try {
        const results = []
        for (const statement of statements) results.push(await statement.run())
        sqlite.exec('COMMIT')
        return results
      } catch (error) {
        sqlite.exec('ROLLBACK')
        throw error
      }
    },
  } as unknown as D1Database
  return { db, sqlite }
}
