import type { NextRequest } from 'next/server'
import { fail, ok, readJson, requireSameOrigin, requireUserId } from '@/lib/server/http'
import { db } from '@/lib/server/tenant'

// Payment collection settings. The list of destinations tenants pay into is
// managed separately through /api/payment-destinations.
export async function GET() {
  const ownerId = await requireUserId()
  if (!ownerId) return fail('Authentication required.', 401)
  const s = await db()
  const { data, error } = await s.from('landlord_payment_settings')
    .select('collection_mode').eq('owner_id', ownerId).maybeSingle()
  if (error) return fail('Unable to load payment settings.', 500)
  return ok({ collectionMode: data?.collection_mode ?? 'direct' })
}

export async function PUT(request: NextRequest) {
  if (!requireSameOrigin(request)) return fail('Invalid request origin.', 403)
  const ownerId = await requireUserId()
  if (!ownerId) return fail('Authentication required.', 401)
  const body = await readJson<{ collectionMode?: unknown }>(request)
  const collectionMode = body?.collectionMode === 'pamodzi' ? 'pamodzi' : 'direct'
  const s = await db()
  const { error } = await s.from('landlord_payment_settings').upsert({
    owner_id: ownerId, collection_mode: collectionMode, updated_at: new Date().toISOString(),
  }, { onConflict: 'owner_id' })
  if (error) return fail('Unable to save payment settings.', 500)
  return ok({ success: true, collectionMode })
}
