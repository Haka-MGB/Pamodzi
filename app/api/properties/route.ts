import type { NextRequest } from 'next/server'
import { addProperty, hasDuplicateProperty } from '@/lib/server/db'
import { fail, ok, readJson, requireSameOrigin, requireUserId } from '@/lib/server/http'
import { parseProperty } from '@/lib/server/validation'

export async function POST(request: NextRequest) {
  if (!requireSameOrigin(request)) return fail('Invalid request origin.', 403)
  const userId = await requireUserId()

  if (!userId) return fail('Authentication required.', 401)

  const input = parseProperty(await readJson(request))
  if (!input) return fail('Check the property details.')

  const duplicate = await hasDuplicateProperty(userId, input)
  if (duplicate) return fail('Duplicate property detected. Same name, location, and type already exists.', 409)

  try {
    const property = await addProperty(userId, input)
    if (!property) return fail('Unable to save property.', 500)
    return ok(property, { status: 201 })
  } catch (error) {
    if (error instanceof Error && error.message === 'PAMODZI_DUPLICATE_PROPERTY') {
      return fail('This property already exists in your account.', 409)
    }
    throw error
  }
}
