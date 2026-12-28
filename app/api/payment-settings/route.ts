import type { NextRequest } from 'next/server'
import { fail, ok, readJson, requireSameOrigin, requireUserId } from '@/lib/server/http'
import { getSupabaseClient } from '@/lib/server/supabase'

export async function GET() {
  const ownerId = await requireUserId()
  if (!ownerId) return fail('Please sign in.', 401)
  const db = await getSupabaseClient() as any
  const { data, error } = await db.from('landlord_payment_settings')
    .select('collection_mode,destination_type,provider,account_name,account_number,instructions')
    .eq('owner_id', ownerId).maybeSingle()
  if (error) return fail('Unable to load payment settings.', 500)
  return ok(data ?? {
    collection_mode: 'direct', destination_type: 'mobile_money',
    provider: '', account_name: '', account_number: '', instructions: '',
  })
}

export async function PUT(request: NextRequest) {
  if (!requireSameOrigin(request)) return fail('Invalid request origin.', 403)
  const ownerId = await requireUserId()
  if (!ownerId) return fail('Please sign in.', 401)
  const body = await readJson<Record<string, unknown>>(request)
  if (!body) return fail('Invalid payment settings.')

  const collectionMode = body.collection_mode === 'pamodzi' ? 'pamodzi' : 'direct'
  const destinationType = body.destination_type === 'bank' ? 'bank' : 'mobile_money'
  const provider = typeof body.provider === 'string' ? body.provider.trim().slice(0, 50) : ''
  const accountName = typeof body.account_name === 'string' ? body.account_name.trim().slice(0, 100) : ''
  const accountNumber = typeof body.account_number === 'string' ? body.account_number.trim().replace(/\s+/g, '').slice(0, 50) : ''
  const instructions = typeof body.instructions === 'string' ? body.instructions.trim().slice(0, 300) : ''

  if (!accountName || !accountNumber || !provider) return fail('Enter the provider, account name and payment number.')
  const db = await getSupabaseClient() as any
  const { error } = await db.from('landlord_payment_settings').upsert({
    owner_id: ownerId, collection_mode: collectionMode, destination_type: destinationType,
    provider, account_name: accountName, account_number: accountNumber,
    instructions, updated_at: new Date().toISOString(),
  }, { onConflict: 'owner_id' })
  if (error) return fail('Unable to save payment settings.', 500)
  return ok({ success: true })
}
