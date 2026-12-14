import type { StudyAction, StudyState } from '../shared/study.ts'
import { apiBase } from '../shared/api.ts'

export interface Receipt {
  action: StudyAction
  date?: string
  outcome: 'saved' | 'stale' | 'rejected'
}

type Mode = IDBTransactionMode
const connections = new Map<string,Promise<IDBDatabase>>()
let active = ''
export function selectAccount(account: string) { active = account }
export const currentAccount = () => active

function database(account = active) {
  if (!account) throw new Error('Sign in before saving progress.')
  const cached = connections.get(account)
  if (cached) return cached
  const connection = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(account === 'owner' ? 'german-before-bed' : 'german-before-bed-' + account, 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore('state')
      request.result.createObjectStore('outbox', { keyPath: 'id' })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => {
      connections.delete(account)
      reject(request.error)
    }
  })
  connections.set(account,connection)
  return connection
}

async function operation<T>(store: string, mode: Mode, run: (store: IDBObjectStore) => IDBRequest<T>, account = active) {
  const db = await database(account)
  return new Promise<T>((resolve, reject) => {
    const transaction = db.transaction(store, mode)
    const request = run(transaction.objectStore(store))
    transaction.oncomplete = () => resolve(request.result)
    transaction.onabort = () => reject(transaction.error)
  })
}

export const readCache = () => operation('state', 'readonly', store => store.get('state')) as Promise<StudyState | undefined>
export const saveCache = (state: StudyState) => operation('state', 'readwrite', store =>
  store.put({...state, admin:undefined, deliveries:[]}, 'state'), state.account)
export const enqueue = (action: StudyAction) => operation('outbox', 'readwrite', store => store.put(action))
export const readQueue = async (account = active) => {
  const actions = await operation('outbox', 'readonly', store => store.getAll(), account) as StudyAction[]
  return actions.sort((a, b) => a.happenedAt - b.happenedAt || Number(a.status === 'undo') - Number(b.status === 'undo'))
}
export const readReceipt = () => operation('state', 'readonly', store => store.get('receipt')) as Promise<Receipt | undefined>

export async function removeSnapshot(account: string) {
  if (account) await operation('state', 'readwrite', store => store.clear(), account)
}

export async function clearDeviceData() {
  await Promise.all([
    operation('state', 'readwrite', store => store.clear()),
    operation('outbox', 'readwrite', store => store.clear()),
  ])
}

async function finishAction(receipt: Receipt, account: string) {
  const db = await database(account)
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(['outbox', 'state'], 'readwrite')
    transaction.objectStore('state').put(receipt, 'receipt')
    transaction.objectStore('outbox').delete(receipt.action.id)
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error)
  })
}

export async function drainQueue(account = active) {
  if (!account) return
  return navigator.locks.request('german-study-outbox', async () => {
    for (const action of await readQueue(account)) {
      // Only pre-migration owner devices could have queued a completion without this field.
      if (account === 'owner' && action.status === 'completed' && action.homework === undefined) action.homework = null
      const response = await fetch(apiBase+'progress', {
        method: 'POST', credentials: 'same-origin',
        signal: AbortSignal.timeout(10000), headers: { 'Content-Type': 'application/json','X-Study-Account':account }, body: JSON.stringify(action),
      })
      if (response.status === 400) {
        await finishAction({ action, outcome: 'rejected' },account)
        continue
      }
      if (!response.ok) throw new Error(`Sync returned ${response.status}`)
      const { outcome, date } = await response.json() as Pick<Receipt, 'outcome' | 'date'>
      await finishAction({ action, outcome, date },account)
    }
  })
}

export function requestBackgroundSync(registration: ServiceWorkerRegistration) {
  const sync = (registration as ServiceWorkerRegistration & { sync?: { register(tag: string): Promise<void> } }).sync
  return sync?.register('study-actions:'+active)
}
