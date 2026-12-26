import type { NextRequest } from 'next/server'
import { fail, ok, readJson } from '@/lib/server/http'
import { verifyPassword } from '@/lib/server/password'
import { allow, clientIp, createTenantToken, db } from '@/lib/server/tenant'
import { parseLoginInput } from '@/lib/server/validation'

export async function POST(request: NextRequest) {
  const input = parseLoginInput(await readJson(request))
  if (!input) return fail('Enter a valid email and password.')
  if (!(await allow(`login-ip:${clientIp(request)}`, 30)) || !(await allow(`login:${input.email}`, 5))) return fail('Too many attempts. Try again shortly.', 429)
  const s = await db()
  const { data: a } = await s.from('tenant_accounts').select('id, password_hash').eq('email', input.email).maybeSingle()
  if (!a || !(await verifyPassword(input.password, a.password_hash))) return fail('Invalid email or password.', 401)
  return ok({ token: createTenantToken(a.id, a.password_hash) })
}
