import type { NextRequest } from 'next/server'
import { fail, ok, readJson, requireSameOrigin, requireUserId } from '@/lib/server/http'
import { db } from '@/lib/server/tenant'

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!requireSameOrigin(request)) return fail('Invalid request origin.', 403)
  const userId = await requireUserId()
  if (!userId) return fail('Authentication required.', 401)
  const body = await readJson<{ action?: string; tenantId?: string }>(request)
  const id = (await params).id
  const s = await db()
  const now = new Date().toISOString()

  let change: Record<string, string>
  let from = 'pending'
  if (body?.action === 'approve') {
    const { data: tenant } = await s.from('tenants').select('id').eq('id', String(body.tenantId)).eq('owner_id', userId).maybeSingle()
    if (!tenant) return fail('Choose one of your tenants.', 404)
    change = { status: 'approved', tenant_id: tenant.id, decided_at: now }
  } else if (body?.action === 'reject') {
    change = { status: 'rejected', decided_at: now }
  } else if (body?.action === 'end') {
    from = 'approved'
    change = { status: 'ended', ended_at: now }
  } else {
    return fail('Unknown action.')
  }

  const { data, error } = await s.from('tenant_links').update(change).eq('id', id).eq('owner_id', userId).eq('status', from).select('id')
  if (error) return error.code === '23505' ? fail('That tenant record is already connected to an account.', 409) : fail('Unable to update.', 500)
  return data.length ? ok({ success: true }) : fail('That request is no longer waiting.', 409)
}
