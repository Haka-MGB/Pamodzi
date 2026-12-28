import type { NextRequest } from 'next/server'
import { fail, ok, readJson, requireSameOrigin, requireUserId } from '@/lib/server/http'
import { db } from '@/lib/server/tenant'
import { notifyTenant } from '@/lib/server/tenant-features'

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ownerId = await requireUserId()
  if (!ownerId) return fail('Authentication required.', 401)
  const s = await db()
  const tenantId = (await params).id
  const { data: tenant } = await s.from('tenants').select('id').eq('id', tenantId).eq('owner_id', ownerId).maybeSingle()
  if (!tenant) return fail('Tenant not found.', 404)
  const { data, error } = await s.from('tenant_rent_terms').select('due_day, grace_days, late_fee_amount, late_fee_type')
    .eq('tenant_id', tenantId).eq('owner_id', ownerId).maybeSingle()
  if (error) return fail('Unable to load rent terms.', 500)
  return ok({ dueDay: data?.due_day ?? null, graceDays: data?.grace_days ?? 0,
    lateFeeAmount: data?.late_fee_amount ?? null, lateFeeType: data?.late_fee_type ?? null })
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!requireSameOrigin(request)) return fail('Invalid request origin.', 403)
  const ownerId = await requireUserId()
  if (!ownerId) return fail('Authentication required.', 401)
  const body = await readJson<Record<string, unknown>>(request)
  const dueDay = body?.dueDay === null ? null : Number(body?.dueDay)
  const graceDays = Number(body?.graceDays ?? 0)
  const feeAmount = body?.lateFeeAmount === null ? null : Number(body?.lateFeeAmount)
  const feeType = body?.lateFeeType === null ? null : body?.lateFeeType
  if ((dueDay !== null && (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 28)) ||
      !Number.isInteger(graceDays) || graceDays < 0 || graceDays > 60 ||
      (feeAmount !== null && (!Number.isFinite(feeAmount) || feeAmount < 0 || feeAmount > 100000)) ||
      (feeAmount !== null && !['fixed', 'percentage'].includes(String(feeType))) ||
      (feeAmount !== null && feeType === 'percentage' && feeAmount > 100) ||
      (feeAmount === null && feeType !== null)) return fail('Check the rent due day, grace period and late fee.')
  const s = await db()
  const tenantId = (await params).id
  const { data: tenant } = await s.from('tenants').select('id').eq('id', tenantId).eq('owner_id', ownerId).maybeSingle()
  if (!tenant) return fail('Tenant not found.', 404)
  const { error } = await s.from('tenant_rent_terms').upsert({
    tenant_id: tenantId, owner_id: ownerId, due_day: dueDay, grace_days: graceDays,
    late_fee_amount: feeAmount, late_fee_type: feeType, updated_at: new Date().toISOString(),
  }, { onConflict: 'tenant_id' })
  if (error) return fail('Unable to save rent terms.', 500)
  const { data: links } = await s.from('tenant_links').select('id, account_id')
    .eq('owner_id', ownerId).eq('tenant_id', tenantId).eq('status', 'approved')
  for (const link of links ?? []) {
    try { await notifyTenant(link.account_id, link.id, 'rent', 'Rent terms updated', 'Your landlord updated your rent due date or late-fee terms.') }
    catch (notifyError) { console.error('Tenant rent terms notification failed', notifyError) }
  }
  return ok({ success: true })
}
