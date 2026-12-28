import type { NextRequest } from 'next/server'
import { fail, ok, readJson, requireSameOrigin, requireUserId } from '@/lib/server/http'
import { db } from '@/lib/server/tenant'
import { parsePaymentDestination } from '@/lib/server/validation'

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!requireSameOrigin(request)) return fail('Invalid request origin.', 403)
  const ownerId = await requireUserId()
  if (!ownerId) return fail('Authentication required.', 401)
  const input = parsePaymentDestination(await readJson(request))
  if (!input) return fail('Check the destination details. Zambian mobile numbers must use a 095/096/097/075/076/077 prefix that matches the provider.')
  const s = await db()
  const { data, error } = await s.from('landlord_payment_destinations')
    .update({
      type: input.type, provider: input.provider,
      account_name: input.accountName, account_number: input.accountNumber,
      instructions: input.instructions, updated_at: new Date().toISOString(),
    })
    .eq('id', (await params).id).eq('owner_id', ownerId).select('id')
  if (error) return fail('Unable to update the destination.', 500)
  return data?.length ? ok({ success: true }) : fail('Destination not found.', 404)
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!requireSameOrigin(request)) return fail('Invalid request origin.', 403)
  const ownerId = await requireUserId()
  if (!ownerId) return fail('Authentication required.', 401)
  const s = await db()
  const { data, error } = await s.from('landlord_payment_destinations')
    .delete().eq('id', (await params).id).eq('owner_id', ownerId).select('id')
  if (error) return fail('Unable to remove the destination.', 500)
  return data?.length ? ok({ success: true }) : fail('Destination not found.', 404)
}
