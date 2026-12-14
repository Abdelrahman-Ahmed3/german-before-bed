import { apiBase } from '../shared/api.ts'

// Service workers outlive their page. Verify the current cookie independently
// before showing a notification, following it or replaying an offline queue.
export async function sessionMatches(account: string) {
  if (!account) return false
  const response = await fetch(apiBase+'session', {
    cache: 'no-store', credentials: 'same-origin', signal: AbortSignal.timeout(8000),
  })
  if (response.status === 401) return false
  if (!response.ok) throw new Error('Session verification unavailable')
  const session = await response.json() as {account?: string}
  return session.account === account
}

export function offlineAccount(tab: string | null, browser: string | null) {
  return tab && browser === tab ? tab : ''
}
