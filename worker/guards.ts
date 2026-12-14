export const fail = (message: string, status: number, headers = {}) =>
  Response.json({message}, {status, headers: {'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff', ...headers}})
export const limited = (seconds: number) => fail('Too many requests. Please wait before trying again.',429,{'Retry-After': String(seconds)})

export async function allowed(db: D1Database, bucket: string, seconds: number, max: number) {
  const now = Date.now()
  const result = await db.prepare(`INSERT INTO limits VALUES(?,?,1)
    ON CONFLICT(bucket) DO UPDATE SET hits = CASE WHEN expires <= ? THEN 1 ELSE hits+1 END,
    expires = CASE WHEN expires <= ? THEN excluded.expires ELSE expires END
    WHERE expires <= ? OR hits < ?`).bind(bucket,now+seconds*1000,now,now,now,max).run()
  return result.meta.changes === 1
}

export async function readBody(request: Request) {
  if (Number(request.headers.get('Content-Length')) > 8192) return fail('Request too large.',413)
  const reader = request.body?.getReader()
  if (!reader) return fail('Body required.',400)
  let expired = false
  const timeout = setTimeout(() => { expired = true; void reader.cancel().catch(() => {}) }, 8000)
  const bytes = new Uint8Array(8192)
  let length = 0
  try {
    for (;;) {
      const {done,value} = await reader.read()
      if (expired) return fail('Request timed out.',408)
      if (done) break
      if (value.length > bytes.length - length) {
        void reader.cancel().catch(() => {})
        return fail('Request too large.',413)
      }
      bytes.set(value,length)
      length += value.length
    }
    return new TextDecoder('utf-8',{fatal:true,ignoreBOM:false}).decode(bytes.subarray(0,length))
  } catch {
    return fail('Invalid request body.',400)
  } finally { clearTimeout(timeout) }
}
