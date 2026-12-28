import crypto from 'crypto'
import type { NextRequest } from 'next/server'
import { fail, ok, readJson } from '@/lib/server/http'
import { hashPassword } from '@/lib/server/password'
import { rateLimit } from '@/lib/server/rate-limit'
import { cleanEmail, cleanText, isEmail } from '@/lib/server/validation'
import { createTenantToken, tenantDb } from '@/lib/server/tenant-auth'

export async function POST(request: NextRequest) {
  const ip = request.headers.get('x-real-ip') || 'unknown-client'
  if (!rateLimit(`tenant-register:${ip}`, 5, 60_000)) return fail('Too many attempts. Try again shortly.', 429)
  const body = await readJson<Record<string, unknown>>(request)
  const name = cleanText(body?.name, 120)
  const email = cleanEmail(body?.email)
  const phone = cleanText(body?.phone, 24).replace(/[\s()-]/g, '')
  const password = typeof body?.password === 'string' ? body.password : ''
  if (name.length < 2 || !isEmail(email) || (phone && !/^\+?\d{7,15}$/.test(phone))) return fail('Check your name, email and phone.')
  if (password.length < 8 || password.length > 128) return fail('Password must be 8 to 128 characters.')
  const passwordHash = await hashPassword(password)
  const id = `ta_${crypto.randomUUID()}`
  const db = await tenantDb()
  const { error } = await db.from('tenant_accounts').insert({
    id, name, email, phone, password_hash: passwordHash,
  })
  if (error) return error.code === '23505' ? fail('That email already has an account.', 409) : fail('Unable to create the account.', 500)
  return ok({ token: createTenantToken(id, passwordHash) }, { status: 201 })
}
