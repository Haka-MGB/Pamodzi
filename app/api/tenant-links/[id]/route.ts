import type { NextRequest } from 'next/server'
import { fail, ok, readJson, requireSameOrigin, requireUserId } from '@/lib/server/http'
import { db } from '@/lib/server/tenant'
import { notifyTenant } from '@/lib/server/tenant-features'

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!requireSameOrigin(request)) return fail('Invalid request origin.', 403)
  const userId = await requireUserId()
  if (!userId) return fail('Authentication required.', 401)
  const body = await readJson<{ action?: string; tenantId?: string }>(request)
  const id = (await params).id
  const s = await db()
  const now = new Date().toISOString()

  const { data: requestRow, error: requestLookupError } = await s.from('tenant_links')
    .select('account_id, status, tenant_id, request_type')
    .eq('id', id).eq('owner_id', userId).maybeSingle()
  if (requestLookupError) {
    console.error('[tenant-approval] Request lookup failed', {
      linkId: id, code: requestLookupError.code, message: requestLookupError.message,
      details: requestLookupError.details, hint: requestLookupError.hint,
    })
    return fail('Unable to load this connection request. Please try again.', 500)
  }
  if (!requestRow) return fail('Connection request not found.', 404)

  let change: Record<string, string>
  let from = 'pending'
  if (body?.action === 'approve') {
    if (requestRow.request_type === 'general') {
      const { error: approvalError } = await s.rpc('approve_tenant_connection', { p_link_id: id, p_owner_id: userId })
      if (approvalError) {
        // Keep the detailed database reason in server logs, never in the public response.
        console.error('[tenant-approval] approve_tenant_connection failed', {
          linkId: id, ownerId: userId, accountId: requestRow.account_id,
          code: approvalError.code, message: approvalError.message,
          details: approvalError.details, hint: approvalError.hint,
        })
        const reason = approvalError.message || ''
        if (reason.includes('UNIT_NO_LONGER_AVAILABLE')) return fail('That unit is no longer available. Ask the tenant to submit a new request.', 409)
        if (reason.includes('REQUEST_NOT_PENDING')) return fail('That request is no longer waiting.', 409)
        if (reason.includes('UNIT_SELECTION_REQUIRED')) return fail('This request has no selected unit. Ask the tenant to submit a new request and choose a vacant unit.', 409)
        if (reason.includes('TENANT_NOT_FOUND')) return fail('The tenant record linked to this request could not be found. Refresh the tenant list and try again.', 404)
        if (reason.includes('ACCOUNT_NOT_FOUND')) return fail('The tenant account linked to this request could not be found. Ask the tenant to sign in again and resend the request.', 404)
        if (reason.includes('PROPERTY_NOT_FOUND')) return fail('The property for this unit could not be found. Check the property and unit records.', 409)
        if (approvalError.code === '23505') return fail('A tenant with these details is already registered. Check the existing tenant records before approving.', 409)
        if (approvalError.code === '23503') return fail('A related property, unit or tenant record is missing. Refresh the records and try again.', 409)
        if (approvalError.code === '23514' || approvalError.code === '23502') return fail('Some required tenant or unit information is invalid or missing. Check the property and unit details.', 409)
        return fail('Approval failed because of a database error. The technical reason has been recorded for diagnosis. Please try again later.', 500)
      }
      try { await notifyTenant(requestRow.account_id, id, 'connection', 'Connection approved', 'Your landlord approved your tenancy connection.') } catch (error) { console.error('Tenant notification failed', error) }
      return ok({ success: true })
    } else {
      const tenantId = requestRow.tenant_id || body?.tenantId
      const { data: tenant } = await s.from('tenants').select('id').eq('id', String(tenantId || '')).eq('owner_id', userId).maybeSingle()
      if (!tenant) return fail('The existing tenant record for this invitation could not be found.', 404)
      change = { status: 'approved', tenant_id: tenant.id, decided_at: now }
    }
  } else if (body?.action === 'reject') {
    change = { status: 'rejected', decided_at: now }
  } else if (body?.action === 'end') {
    from = 'approved'
    change = { status: 'ended', ended_at: now }
  } else {
    return fail('Unknown action.')
  }

  const { data, error } = await s.from('tenant_links').update(change).eq('id', id).eq('owner_id', userId).eq('status', from).select('id')
  if (error) {
    console.error('[tenant-approval] Tenant link update failed', {
      linkId: id, ownerId: userId, action: body?.action,
      code: error.code, message: error.message, details: error.details, hint: error.hint,
    })
    return error.code === '23505' ? fail('That tenant record is already connected to an account.', 409) : fail('Unable to update the connection request. Please try again.', 500)
  }
  if (!data?.length) return fail('That request is no longer waiting.', 409)

  const messages: Record<string, [string, string]> = {
    approve: ['Connection approved', 'Your landlord approved your tenancy connection.'],
    reject: ['Connection not approved', 'Your landlord did not approve this connection request.'],
    end: ['Tenancy connection ended', 'Your tenancy connection has ended. Previous records remain read-only.'],
  }
  const [title, message] = messages[body!.action!]
  try { await notifyTenant(requestRow.account_id, id, 'connection', title, message) } catch (error) { console.error('Tenant notification failed', error) }
  return ok({ success: true })
}
