import crypto from 'crypto'
import type { NextRequest } from 'next/server'
import { fail, ok, readJson, requireSameOrigin, requireUserId } from '@/lib/server/http'
import { db } from '@/lib/server/tenant'

export async function POST(request: NextRequest) {
  if (!requireSameOrigin(request)) return fail('Invalid request origin.', 403)
  const ownerId = await requireUserId()
  if (!ownerId) return fail('Authentication required.', 401)
  const body = await readJson<{ tenantId?: unknown }>(request)
  const tenantId = typeof body?.tenantId === 'string' ? body.tenantId : ''
  if (!tenantId) return fail('Tenant record is required.')
  const s = await db()
  const { data: tenant } = await s.from('tenants').select('id, property_id, unit')
    .eq('id', tenantId).eq('owner_id', ownerId).maybeSingle()
  if (!tenant) return fail('Tenant record not found.', 404)
  const { data: unit } = await s.from('units').select('id, tenant_id')
    .eq('owner_id', ownerId).eq('property_id', tenant.property_id)
    .eq('unit_name', tenant.unit).eq('tenant_id', tenantId).maybeSingle()
  if (!unit) return fail('The tenant record is not assigned to a matching unit.', 409)

  const token = crypto.randomBytes(32).toString('base64url')
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex')
  const id = `ti_${crypto.randomUUID()}`
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()
  const { error } = await s.from('tenant_invitations').insert({
    id, owner_id: ownerId, tenant_id: tenantId, token_hash: tokenHash, expires_at: expiresAt,
  })
  if (error) return fail('Unable to create the invitation.', 500)
  return ok({ token, expiresAt })
}
