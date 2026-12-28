import crypto from 'crypto'
import type { NextRequest } from 'next/server'
import { fail, ok, readJson, requireSameOrigin, requireUserId } from '@/lib/server/http'
import { db } from '@/lib/server/tenant'
import { parsePaymentDestination } from '@/lib/server/validation'

const MAX_DESTINATIONS = 10

export async function GET() {
  const ownerId = await requireUserId()
  if (!ownerId) return fail('Authentication required.', 401)
  const s = await db()
  const { data, error } = await s.from('landlord_payment_destinations')
    .select('id, type, provider, account_name, account_number, instructions, position')
    .eq('owner_id', ownerId).order('position')
  if (error) return fail('Unable to load payment destinations.', 500)
  const destinations = (data ?? []).map((row: any) => ({
    id: row.id, type: row.type, provider: row.provider,
    accountName: row.account_name, accountNumber: row.account_number,
    instructions: row.instructions, position: row.position,
  }))
  return ok({ destinations })
}

export async function POST(request: NextRequest) {
  if (!requireSameOrigin(request)) return fail('Invalid request origin.', 403)
  const ownerId = await requireUserId()
  if (!ownerId) return fail('Authentication required.', 401)
  const input = parsePaymentDestination(await readJson(request))
  if (!input) return fail('Check the destination details. Zambian mobile numbers must use a 095/096/097/075/076/077 prefix that matches the provider.')
  const s = await db()
  const { count, error: countError } = await s.from('landlord_payment_destinations')
    .select('id', { count: 'exact', head: true }).eq('owner_id', ownerId)
  if (countError) return fail('Unable to save the destination.', 500)
  if ((count ?? 0) >= MAX_DESTINATIONS) return fail('You can keep at most ten payment destinations.', 409)
  const now = new Date().toISOString()
  const id = `dest_${crypto.randomUUID()}`
  const { error } = await s.from('landlord_payment_destinations').insert({
    id, owner_id: ownerId, type: input.type, provider: input.provider,
    account_name: input.accountName, account_number: input.accountNumber,
    instructions: input.instructions, position: count ?? 0,
    created_at: now, updated_at: now,
  })
  if (error) return fail('Unable to save the destination.', 500)
  return ok({ success: true, id }, { status: 201 })
}
