import crypto from 'crypto'
import { db } from './tenant'

export type TenantTokenPurpose = 'verify_email' | 'reset_password'

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]!))

export async function notifyTenant(accountId: string, linkId: string | null, type: string, title: string, message: string, dedupeKey?: string) {
  const s = await db()
  const { error } = await s.from('tenant_notifications').insert({
    id: `tn_${crypto.randomUUID()}`, account_id: accountId, link_id: linkId,
    type, title: title.slice(0, 120), message: message.slice(0, 500), ...(dedupeKey ? { dedupe_key: dedupeKey } : {}),
  })
  if (error?.code === '23505' && dedupeKey) return
  if (error) throw new Error('Unable to create tenant notification.')
}

export async function createTenantActionToken(accountId: string, purpose: TenantTokenPurpose, ttlSeconds: number, targetEmail?: string) {
  const token = crypto.randomBytes(32).toString('base64url')
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex')
  const s = await db()
  const { error } = await s.from('tenant_account_tokens').insert({
    id: `tat_${crypto.randomUUID()}`, account_id: accountId, purpose,
    token_hash: tokenHash, target_email: targetEmail ?? null, expires_at: new Date(Date.now() + ttlSeconds * 1000).toISOString(),
  })
  if (error) throw new Error('Unable to create account token.')
  return token
}

export async function consumeTenantActionToken(token: string, purpose: TenantTokenPurpose) {
  if (!/^[A-Za-z0-9_-]{30,100}$/.test(token)) return null
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex')
  const s = await db()
  const { data, error } = await s.from('tenant_account_tokens')
    .select('id, account_id, target_email').eq('token_hash', tokenHash).eq('purpose', purpose)
    .is('consumed_at', null).gt('expires_at', new Date().toISOString()).maybeSingle()
  if (error || !data) return null
  const { data: used, error: useError } = await s.from('tenant_account_tokens')
    .update({ consumed_at: new Date().toISOString() }).eq('id', data.id).is('consumed_at', null).select('id')
  if (useError || !used?.length) return null
  return { accountId: data.account_id as string, targetEmail: (data.target_email as string | null) ?? null }
}

export async function sendTenantActionEmail(input: {
  email: string; name: string; purpose: TenantTokenPurpose; token: string;
}) {
  const key = process.env.RESEND_API_KEY
  const from = process.env.PAMODZI_EMAIL_FROM
  const baseUrl = process.env.PAMODZI_APP_URL
  if (!key || !from || !baseUrl || !baseUrl.startsWith('https://')) throw new Error('Email delivery is not configured with a valid HTTPS app URL.')
  const path = input.purpose === 'verify_email' ? '/api/tenant/verify-email' : '/api/tenant/password/reset'
  const url = `${baseUrl.replace(/\/$/, '')}${path}?token=${encodeURIComponent(input.token)}`
  const subject = input.purpose === 'verify_email' ? 'Verify your Pamodzi account' : 'Reset your Pamodzi password'
  const action = input.purpose === 'verify_email' ? 'Verify email address' : 'Continue to password reset'
  const html = `<p>Hello ${escapeHtml(input.name)},</p><p>${subject}.</p><p><a href="${url}">${action}</a></p><p>This link expires in one hour. If you did not request this, ignore this email.</p>`
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to: [input.email], subject, html }),
    cache: 'no-store',
  })
  if (!response.ok) throw new Error('Email delivery failed.')
}
