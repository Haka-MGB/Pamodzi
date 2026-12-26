import type { NextRequest } from 'next/server'
import { fail, ok, readJson } from '@/lib/server/http'
import { cleanEmail, cleanText, isEmail } from '@/lib/server/validation'
import { db, requireAccount } from '@/lib/server/tenant'
import { createTenantActionToken, sendTenantActionEmail } from '@/lib/server/tenant-features'

export async function PATCH(request: NextRequest) {
  const account = await requireAccount(request)
  if (!account) return fail('Please sign in again.', 401)
  const body = await readJson<Record<string, unknown>>(request)
  const name = cleanText(body?.name, 100)
  const phone = cleanText(body?.phone, 20).replace(/[\s()-]/g, '')
  const email = cleanEmail(body?.email)
  if (name.length < 2 || (phone && !/^\+?\d{7,15}$/.test(phone)) || !isEmail(email)) return fail('Check your profile details.')
  const s = await db()
  const emailChanged = email !== account.email
  if (emailChanged) {
    const [currentEmail, pendingEmail] = await Promise.all([
      s.from('tenant_accounts').select('id').eq('email', email).neq('id', account.id).maybeSingle(),
      s.from('tenant_accounts').select('id').eq('pending_email', email).neq('id', account.id).maybeSingle(),
    ])
    if (currentEmail.data || pendingEmail.data) return fail('That email is already in use or awaiting verification.', 409)
  }
  const { error } = await s.from('tenant_accounts').update({
    name, phone, ...(emailChanged ? { pending_email: email } : {}),
    updated_at: new Date().toISOString(),
  }).eq('id', account.id)
  if (error) return fail('Unable to update your profile.', error.code === '23505' ? 409 : 500)
  if (emailChanged) {
    const token = await createTenantActionToken(account.id, 'verify_email', 3600, email)
    try { await sendTenantActionEmail({ email, name, purpose: 'verify_email', token, baseUrl: request.nextUrl.origin }) }
    catch { return fail('Profile saved, but the verification email could not be sent. Request another verification email.', 503) }
  }
  return ok({ success: true, emailVerificationRequired: emailChanged })
}
