import crypto from 'crypto'
import type { NextRequest } from 'next/server'
import { getSessionSecret } from './config'
import { getSupabaseClient } from './supabase'

const TTL_SECONDS = 60 * 60 * 24 * 7

export async function tenantDb(): Promise<any> {
  return getSupabaseClient() as any
}

const sign = (value: string) =>
  crypto.createHmac('sha256', getSessionSecret()).update(value).digest('base64url')

const passwordVersion = (hash: string) => sign(`tenant-password-version.${hash}`).slice(0, 16)

export function createTenantToken(accountId: string, passwordHash: string) {
  const payload = Buffer.from(JSON.stringify({
    accountId,
    version: passwordVersion(passwordHash),
    exp: Math.floor(Date.now() / 1000) + TTL_SECONDS,
  })).toString('base64url')
  return `tn.${payload}.${sign(`tn.${payload}`)}`
}

export async function requireTenantAccount(request: NextRequest) {
  const token = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')
  const [kind, payload, signature] = token.split('.')
  if (kind !== 'tn' || !payload || !signature) return null

  const expected = Buffer.from(sign(`tn.${payload}`))
  const actual = Buffer.from(signature)
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null

  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
    if (!decoded.accountId || !Number.isFinite(decoded.exp) || decoded.exp < Date.now() / 1000) return null
    const db = await tenantDb()
    const { data, error } = await db.from('tenant_accounts')
      .select('id,name,email,phone,password_hash')
      .eq('id', decoded.accountId)
      .maybeSingle()
    if (error || !data || passwordVersion(data.password_hash) !== decoded.version) return null
    return data
  } catch {
    return null
  }
}

export async function findTenantLink(accountId: string, linkId: string) {
  const db = await tenantDb()
  const { data: link, error } = await db.from('tenant_links').select('*')
    .eq('id', linkId).eq('account_id', accountId)
    .in('status', ['approved', 'ended']).maybeSingle()
  if (error || !link) return null
  const { data: tenant, error: tenantError } = await db.from('tenants').select('*')
    .eq('id', link.tenant_id).eq('owner_id', link.owner_id).maybeSingle()
  if (tenantError || !tenant) return null
  return { link, tenant }
}

export function cleanTenantText(value: unknown, max = 120) {
  return typeof value === 'string' ? value.trim().replace(/[<>\u0000-\u001f]/g, '').slice(0, max) : ''
}
