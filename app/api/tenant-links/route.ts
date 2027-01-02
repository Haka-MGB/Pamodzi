import { fail, ok, requireUserId } from '@/lib/server/http'
import { db } from '@/lib/server/tenant'

// Requests and connections for the signed-in landlord.
export async function GET() {
  const userId = await requireUserId()
  if (!userId) return fail('Authentication required.', 401)
  const s = await db()
  const { data: links, error } = await s.from('tenant_links').select('id, status, tenant_id, account_id, requested_at, request_type, requested_property_id, requested_unit_id')
    .eq('owner_id', userId).order('requested_at', { ascending: false })
  if (error) return fail('Unable to load requests.', 500)
  const result = await Promise.all((links as any[]).map(async l => {
    const { data: a } = await s.from('tenant_accounts').select('name, email, phone').eq('id', l.account_id).maybeSingle()
    let selectedUnit = null
    let existingTenant = null
    if (l.tenant_id) {
      const { data: tenant } = await s.from('tenants').select('id, name, unit, property_name')
        .eq('id', l.tenant_id).eq('owner_id', userId).maybeSingle()
      if (tenant) existingTenant = { id: tenant.id, name: tenant.name, unit: tenant.unit, property: tenant.property_name }
    }
    if (l.requested_unit_id) {
      const { data: unit } = await s.from('units').select('id, unit_name, unit_number, property_id').eq('id', l.requested_unit_id).eq('owner_id', userId).maybeSingle()
      if (unit) {
        const { data: property } = await s.from('properties').select('name').eq('id', unit.property_id).eq('owner_id', userId).maybeSingle()
        selectedUnit = { id: unit.id, unit: unit.unit_name, unitNumber: unit.unit_number, property: property?.name ?? '' }
      }
    }
    return { id: l.id, status: l.status, tenantId: l.tenant_id, requestedAt: l.requested_at,
      requestType: l.request_type, selectedUnit, existingTenant, account: a }
  }))
  return ok({ links: result })
}
