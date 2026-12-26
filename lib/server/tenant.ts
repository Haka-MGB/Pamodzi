import crypto from 'crypto'
import type { NextRequest } from 'next/server'
import { getSessionSecret } from './config'
import { getSupabaseClient } from './supabase'

const TTL = 60 * 60 * 24 * 7

// The new tables are not in the generated Database types.
export async function db(): Promise<any> {
  return getSupabaseClient()
}

const sign = (v: string) => crypto.createHmac('sha256', getSessionSecret()).update(v).digest('base64url')
const version = (hash: string) => sign(`v.${hash}`).slice(0, 16)

// Three parts starting "tn", so landlord session checks always reject it.
export function createTenantToken(accountId: string, hash: string) {
  const body = Buffer.from(JSON.stringify({ accountId, v: version(hash), exp: Math.floor(Date.now() / 1000) + TTL })).toString('base64url')
  return `tn.${body}.${sign(`tn.${body}`)}`
}

export async function requireAccount(request: NextRequest) {
  const [kind, body, sig] = (request.headers.get('authorization') ?? '').replace(/^Bearer /, '').split('.')
  if (kind !== 'tn' || !body || !sig) return null
  const expected = Buffer.from(sign(`tn.${body}`))
  const actual = Buffer.from(sig)
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null
  const s = await db()
  let p: { accountId?: string; v?: string; exp?: number }
  try { p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) } catch { return null }
  if (!p || typeof p.accountId !== 'string' || typeof p.v !== 'string' || typeof p.exp !== 'number' || p.exp < Date.now() / 1000) return null
  const { data: a } = await s.from('tenant_accounts').select('id, name, email, phone, password_hash, email_verified_at, pending_email').eq('id', p.accountId).maybeSingle()
  return a && a.email_verified_at && version(a.password_hash) === p.v ? a : null
}

// A link is only usable by its own account, and only after approval.
export async function findLink(accountId: string, linkId: string) {
  const s = await db()
  const { data: link } = await s.from('tenant_links').select('*').eq('id', linkId).eq('account_id', accountId)
    .in('status', ['approved', 'ended']).maybeSingle()
  if (!link) return null
  const { data: tenant } = await s.from('tenants').select('*').eq('id', link.tenant_id).eq('owner_id', link.owner_id).maybeSingle()
  return tenant ? { link, tenant } : null
}

// No 0/O or 1/I, so codes are easy to type.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export const newCode = () => Array.from({ length: 8 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('')
export const cleanCode = (v: unknown) => (typeof v === 'string' ? v.toUpperCase().replace(/[^A-Z0-9]/g, '') : '')

export const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lusaka' })

// Counted in the database so the limit holds across server instances.
// The key is hashed so emails and addresses are not stored.
export async function allow(key: string, limit: number, seconds = 60) {
  const s = await db()
  const { data, error } = await s.rpc('pamodzi_rate_hit', { p_key: sign(`rl.${key}`), p_limit: limit, p_seconds: seconds })
  if (error) throw new Error('Rate limit check failed.')
  return data === true
}

export const clientIp = (request: NextRequest) => request.headers.get('x-real-ip') ?? 'unknown'
