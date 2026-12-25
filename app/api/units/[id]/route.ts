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
  const unit = await updateUnit(userId, id, updates)
  if (!unit) return fail('Unit not found.', 404)
  return ok(unit)
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!requireSameOrigin(request)) return fail('Invalid request origin.', 403)
  const userId = await requireUserId()
  if (!userId) return fail('Authentication required.', 401)

  const id = (await params).id
  const unit = await deleteUnit(userId, id)
  if (!unit) return fail('Unit not found.', 404)
  return ok(unit)
}
