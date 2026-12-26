import type { NextRequest } from 'next/server'
import { fail, ok, requireSameOrigin, requireUserId } from '@/lib/server/http'
import { db, newCode } from '@/lib/server/tenant'

export async function GET() {
  const userId = await requireUserId()
  if (!userId) return fail('Authentication required.', 401)
  const s = await db()
  // Create the code the first time; never overwrite an existing one here.
  await s.from('landlord_codes').upsert({ owner_id: userId, code: newCode() }, { onConflict: 'owner_id', ignoreDuplicates: true })
  const { data } = await s.from('landlord_codes').select('code').eq('owner_id', userId).maybeSingle()
  return data ? ok({ code: data.code }) : fail('Unable to get your code.', 500)
}

// Replace the code. Existing connections stay; the old code stops working.
export async function POST(request: NextRequest) {
  if (!requireSameOrigin(request)) return fail('Invalid request origin.', 403)
  const userId = await requireUserId()
  if (!userId) return fail('Authentication required.', 401)
  const code = newCode()
  const s = await db()
  const { error } = await s.from('landlord_codes').upsert({ owner_id: userId, code, created_at: new Date().toISOString() }, { onConflict: 'owner_id' })
  return error ? fail('Unable to change your code.', 500) : ok({ code })
}
