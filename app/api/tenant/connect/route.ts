import crypto from 'crypto'
import type { NextRequest } from 'next/server'
import { fail, ok, readJson } from '@/lib/server/http'
import { allow, cleanCode, db, requireAccount } from '@/lib/server/tenant'

// Resolve a landlord code to vacant units only. Tenant names and occupied units are never exposed.
export async function GET(request: NextRequest) {
  const account = await requireAccount(request)
  if (!account) return fail('Please sign in again.', 401)
  if (!(await allow(`connect-units:${account.id}`, 10))) return fail('Too many attempts. Try again shortly.', 429)

  const code = cleanCode(new URL(request.url).searchParams.get('code'))
  if (!code) return fail('Enter your landlord code.')
  const s = await db()
  const { data: landlord } = await s.from('landlord_codes').select('owner_id').eq('code', code).maybeSingle()
  if (!landlord) return fail('That code is not valid. Ask your landlord for the current one.', 404)

  const { data: units, error } = await s.from('units')
    .select('id, property_id, unit_name, unit_number, rent_amount')
    .eq('owner_id', landlord.owner_id).is('tenant_id', null).eq('status', 'vacant')
    .order('property_id').order('unit_name')
  if (error) return fail('Unable to load available units.', 500)

  const propertyIds = [...new Set((units ?? []).map((unit: any) => unit.property_id))]
  const { data: properties } = propertyIds.length
    ? await s.from('properties').select('id, name, location').eq('owner_id', landlord.owner_id).in('id', propertyIds)
    : { data: [] }
  const byId = new Map((properties ?? []).map((property: any) => [property.id, property]))
  return ok({ units: (units ?? []).map((unit: any) => {
    const property = byId.get(unit.property_id) as any
    return {
      id: unit.id, propertyId: unit.property_id, unit: unit.unit_name,
      unitNumber: unit.unit_number, rent: unit.rent_amount,
      property: property?.name ?? '', location: property?.location ?? '',
    }
  }) })
}

export async function POST(request: NextRequest) {
  const account = await requireAccount(request)
  if (!account) return fail('Please sign in again.', 401)
  if (!(await allow(`connect:${account.id}`, 5))) return fail('Too many attempts. Try again shortly.', 429)

  const body = await readJson<{ code?: unknown; unitId?: unknown }>(request)
  const code = cleanCode(body?.code)
  const unitId = typeof body?.unitId === 'string' ? body.unitId.trim() : ''
  if (!code || !unitId) return fail('Enter your landlord code and select an available unit.')

  const s = await db()
  const { data: landlord } = await s.from('landlord_codes').select('owner_id').eq('code', code).maybeSingle()
  if (!landlord) return fail('That code is not valid. Ask your landlord for the current one.', 404)

  const { data: unit } = await s.from('units').select('id, property_id')
    .eq('id', unitId).eq('owner_id', landlord.owner_id).is('tenant_id', null).eq('status', 'vacant').maybeSingle()
  if (!unit) return fail('That unit is no longer available. Refresh the list and choose another.', 409)

  const { error } = await s.from('tenant_links').insert({
    id: `tl_${crypto.randomUUID()}`, account_id: account.id, owner_id: landlord.owner_id,
    request_type: 'general', requested_property_id: unit.property_id, requested_unit_id: unit.id,
  })
  if (error) return error.code === '23505'
    ? fail('You already have a request waiting for this landlord.', 409)
    : fail('Unable to send the request.', 500)
  return ok({ success: true }, { status: 201 })
}
