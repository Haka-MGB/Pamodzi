import crypto from 'crypto'
import type { NextRequest } from 'next/server'
import { fail, ok, readJson } from '@/lib/server/http'
import { hashPassword } from '@/lib/server/password'
import { allow, clientIp, createTenantToken, db } from '@/lib/server/tenant'
import { cleanEmail, cleanText, isEmail } from '@/lib/server/validation'
import { createTenantActionToken, sendTenantActionEmail } from '@/lib/server/tenant-features'

export async function POST(request: NextRequest) {
  if (!(await allow(`register:${clientIp(request)}`, 5))) return fail('Too many attempts. Try again shortly.', 429)
  const b = await readJson<Record<string, unknown>>(request)
  const name = cleanText(b?.name)
  const email = cleanEmail(b?.email)
  const phone = cleanText(b?.phone, 20).replace(/[\s()-]/g, '')
  const password = typeof b?.password === 'string' ? b.password : ''
  if (name.length < 2 || !isEmail(email) || (phone && !/^\+?\d{7,15}$/.test(phone))) return fail('Check your name, email and phone.')
  if (password.length < 8 || password.length > 128) return fail('Password must be 8 to 128 characters.')

  const password_hash = await hashPassword(password)
  const id = `ta_${crypto.randomUUID()}`
  const s = await db()
  const { error } = await s.from('tenant_accounts').insert({ id, name, email, phone, password_hash })
  if (error) return error.code === '23505' ? fail('That email already has an account.', 409) : fail('Unable to create the account.', 500)
  // Disposable/test deployments may disable email delivery entirely. In that
  // mode accounts are verified immediately so integration flows can sign in;
  // production keeps the emailed verification link.
  const isNonProductionDeployment = process.env.NODE_ENV !== 'production' || process.env.VERCEL_ENV === 'preview'
  if (isNonProductionDeployment && process.env.PAMODZI_AUTO_VERIFY_ACCOUNTS === 'true') {
    const { error: verifyError } = await s.from('tenant_accounts')
      .update({ email_verified_at: new Date().toISOString() }).eq('id', id)
    if (verifyError) return fail('Account created, but automatic verification failed. Request a verification email from sign-in.', 500)
    return ok({ token: createTenantToken(id, password_hash) }, { status: 201 })
  }
  try {
    const token = await createTenantActionToken(id, 'verify_email', 3600, email)
    await sendTenantActionEmail({ email, name, purpose: 'verify_email', token })
  } catch {
    return fail('Account created, but the verification email could not be sent. Use resend verification from sign-in.', 503)
  }
  return ok({ verificationRequired: true }, { status: 201 })
}
