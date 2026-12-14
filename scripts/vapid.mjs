import { writeFileSync } from 'node:fs'

const subject = process.argv[2]
if (!subject || !/^mailto:[^\s@]+@[^\s@]+$/.test(subject)) {
  console.error('Usage: node scripts/vapid.mjs mailto:you@example.com')
  process.exit(1)
}

const keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
const publicKey = Buffer.from(await crypto.subtle.exportKey('raw', keys.publicKey)).toString('base64url')
const privateKey = (await crypto.subtle.exportKey('jwk', keys.privateKey)).d
const secrets = { VAPID_SUBJECT: subject, VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey }
writeFileSync('.env.vapid.json', JSON.stringify(secrets, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
console.log('Created .env.vapid.json for Wrangler secret bulk.')
