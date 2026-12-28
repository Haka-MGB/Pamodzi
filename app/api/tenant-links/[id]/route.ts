import type { NextRequest } from 'next/server'
import { fail, ok, readJson, requireSameOrigin, requireUserId } from '@/lib/server/http'
import { getSupabaseClient } from '@/lib/server/supabase'

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!requireSameOrigin(request)) return fail('Invalid request origin.', 403)
  const ownerId = await requireUserId()
  if (!ownerId) return fail('Please sign in.', 401)
  const body = await readJson<{ action?: unknown }>(request)
  const action = body?.action
  if (!['approve', 'reject', 'end'].includes(String(action))) return fail('Choose a valid connection action.')

  const db = await getSupabaseClient() as any
  const linkId = (await params).id
  const { data: link, error } = await db.from('tenant_links')
    .select('id,account_id,tenant_id,status')
    .eq('id', linkId).eq('owner_id', ownerId).maybeSingle()
  if (error || !link) return fail('Connection request not found.', 404)

  if (action === 'approve') {
    if (link.status !== 'pending') return fail('Only pending requests can be approved.', 409)
    const { data: account } = await db.from('tenant_accounts')
      .select('email,phone').eq('id', link.account_id).maybeSingle()
    if (!account) return fail('Tenant account not found.', 404)

    let tenantQuery = db.from('tenants').select('id').eq('owner_id', ownerId)
    if (account.email) tenantQuery = tenantQuery.eq('email', account.email)
    else if (account.phone) tenantQuery = tenantQuery.eq('phone', account.phone)
    else return fail('The tenant must add an email or phone number before approval.')

    const { data: matches, error: matchError } = await tenantQuery.limit(2)
    if (matchError || !matches || matches.length !== 1) {
      return fail(matches?.length ? 'More than one tenant matches this account. Update the tenant details first.' : 'No tenant matches this account. Add the tenant with the same email or phone first.', 409)
    }
    const { error: updateError } = await db.from('tenant_links').update({
      tenant_id: matches[0].id, status: 'approved', updated_at: new Date().toISOString(),
    }).eq('id', linkId).eq('owner_id', ownerId).eq('status', 'pending')
    if (updateError) return fail('Unable to approve this connection.', 500)
    return ok({ success: true, status: 'approved' })
  }

  if (action === 'reject') {
    if (link.status !== 'pending') return fail('Only pending requests can be rejected.', 409)
    const { error: updateError } = await db.from('tenant_links').update({
      status: 'rejected', updated_at: new Date().toISOString(),
    }).eq('id', linkId).eq('owner_id', ownerId).eq('status', 'pending')
    if (updateError) return fail('Unable to reject this connection.', 500)
    return ok({ success: true, status: 'rejected' })
  }

  if (link.status !== 'approved') return fail('Only active connections can be ended.', 409)
  const { error: updateError } = await db.from('tenant_links').update({
    status: 'ended', ended_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  }).eq('id', linkId).eq('owner_id', ownerId).eq('status', 'approved')
  if (updateError) return fail('Unable to end this connection.', 500)
  return ok({ success: true, status: 'ended' })
}
