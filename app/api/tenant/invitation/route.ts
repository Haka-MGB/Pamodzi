import crypto from 'crypto'
import type { NextRequest } from 'next/server'
import { fail, ok, readJson } from '@/lib/server/http'
import { allow, db, requireAccount } from '@/lib/server/tenant'

export async function POST(request: NextRequest) {
  const account = await requireAccount(request)
  if (!account) return fail('Please sign in again.', 401)
  if (!(await allow(`tenant-invite:${account.id}`, 5))) return fail('Too many attempts. Try again shortly.', 429)

  const body = await readJson<{ token?: unknown }>(request)
  const token = typeof body?.token === 'string' ? body.token.trim() : ''
  if (token.length < 32 || token.length > 128) return fail('This invitation is not valid.', 400)

  const hash = crypto.createHash('sha256').update(token).digest('hex')
  const s = await db()
  const { data: invitation } = await s.from('tenant_invitations')
    .select('id, owner_id, tenant_id, used_at')
    .eq('token_hash', hash)
    .is('revoked_at', null)
    .is('used_at', null)
    .gt('expires_at', new Date().toISOString())
    .maybeSingle()
  if (!invitation) return fail('This invitation has expired or was revoked.', 404)

  const { data: tenant } = await s.from('tenants').select('id, property_id')
    .eq('id', invitation.tenant_id).eq('owner_id', invitation.owner_id).maybeSingle()
  if (!tenant) return fail('The tenancy invitation is no longer available.', 404)

  const { error } = await s.from('tenant_links').insert({
    id: `tl_${crypto.randomUUID()}`,
    account_id: account.id,
    owner_id: invitation.owner_id,
    tenant_id: invitation.tenant_id,
    request_type: 'invitation',
    invitation_id: invitation.id,
    requested_property_id: tenant.property_id,
  })
  if (error) return error.code === '23505'
    ? fail('You already have a pending connection request for this landlord or tenancy, or this invitation has already been used.', 409)
    : fail('Unable to send the invitation request.', 500)

  // The unique invitation_id index prevents concurrent reuse; used_at also
  // records the consumed state for auditing and future revocation controls.
  await s.from('tenant_invitations').update({ used_at: new Date().toISOString() })
    .eq('id', invitation.id).is('used_at', null)

  return ok({ success: true }, { status: 201 })
}
