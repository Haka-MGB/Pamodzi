import type { NextRequest } from 'next/server'
import { updateTenant, deleteTenant, verifyUserPassword } from '@/lib/server/db'
import { fail, ok, readJson, requireSameOrigin, requireUserId } from '@/lib/server/http'
import { parseTenantUpdates } from '@/lib/server/validation'

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!requireSameOrigin(request)) return fail('Invalid request origin.', 403)
  const userId = await requireUserId()
  if (!userId) return fail('Authentication required.', 401)

  const input = parseTenantUpdates(await readJson(request))
  if (!input) return fail('Check the tenant details.')
  const id = (await params).id
  try {
    const updated = await updateTenant(userId, id, input)
    if (!updated) return fail('Tenant not found or could not be updated.', 404)
    return ok(updated)
  } catch (error) {
    if (error instanceof Error && error.message === 'PAMODZI_DUPLICATE_TENANT') {
      return fail('A tenant with this email, phone number, or NRC already exists in your account.', 409)
    }
    throw error
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!requireSameOrigin(request)) return fail('Invalid request origin.', 403)
  const userId = await requireUserId()
  if (!userId) return fail('Authentication required.', 401)
  const id = (await params).id
  const body = await readJson<{ password?: string }>(request)
  if (!body || !body.password) return fail('Password required to delete.', 400)

  const passwordValid = await verifyUserPassword(userId, body.password)
  if (!passwordValid) return fail('Invalid password.', 401)

  const removed = await deleteTenant(userId, id)
  if (!removed) return fail('Tenant not found.', 404)
  return ok(removed)
}
