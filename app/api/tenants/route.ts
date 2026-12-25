import type { NextRequest } from 'next/server'
import { addTenant } from '@/lib/server/db'
import { fail, ok, readJson, requireSameOrigin, requireUserId } from '@/lib/server/http'
import { parseTenant } from '@/lib/server/validation'

export async function POST(request: NextRequest) {
  if (!requireSameOrigin(request)) return fail('Invalid request origin.', 403)
  const userId = await requireUserId()
  
  if (!userId) return fail('Authentication required.', 401)

  const input = parseTenant(await readJson(request))
  if (!input) return fail('Check the tenant details.')
  
  try {
    const tenant = await addTenant(userId, input)
    if (!tenant) return fail('Unable to save tenant.', 500)
    return ok(tenant, { status: 201 })
  } catch (error) {
    if (error instanceof Error && error.message === 'PAMODZI_DUPLICATE_TENANT') {
      return fail('A tenant with this email, phone number, or NRC already exists in your account.', 409)
    }
    throw error
  }
}
