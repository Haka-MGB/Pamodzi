import type { NextRequest } from 'next/server'
import { updateUnit, deleteUnit } from '@/lib/server/db'
import { fail, ok, readJson, requireSameOrigin, requireUserId } from '@/lib/server/http'
import { parseUnitUpdates } from '@/lib/server/validation'

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!requireSameOrigin(request)) return fail('Invalid request origin.', 403)
  const userId = await requireUserId()
  if (!userId) return fail('Authentication required.', 401)

  const input = parseUnitUpdates(await readJson<Record<string, unknown>>(request))
  if (!input) return fail('Check the unit update details.')

  const id = (await params).id
  try {
    const unit = await updateUnit(userId, id, input)
    if (!unit) return fail('Unit not found or could not be updated.', 404)
    return ok(unit)
  } catch (error) {
    if (error instanceof Error && error.message === 'PAMODZI_DUPLICATE_UNIT') {
      return fail('A unit with this name already exists in this property.', 409)
    }
    if (error instanceof Error && error.message === 'PAMODZI_OCCUPIED_UNIT_RENAME') {
      return fail('An occupied unit cannot be renamed until its tenant is removed or reassigned.', 409)
    }
    throw error
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!requireSameOrigin(request)) return fail('Invalid request origin.', 403)
  const userId = await requireUserId()
  if (!userId) return fail('Authentication required.', 401)

  const id = (await params).id
  const result = await deleteUnit(userId, id)
  if (!result.ok && result.reason === 'occupied') {
    return fail('This unit still has a tenant assigned. Remove or reassign the tenant before deleting the unit.', 409)
  }
  if (!result.ok) return fail('Unit not found.', 404)
  return ok(result.unit)
}
