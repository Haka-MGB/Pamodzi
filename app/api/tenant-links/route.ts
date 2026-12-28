import crypto from 'crypto'
import { NextRequest } from 'next/server'
import { fail, ok, requireSameOrigin, requireUserId } from '@/lib/server/http'
import { getSupabaseClient } from '@/lib/server/supabase'

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
function newCode() {
  return Array.from({ length: 8 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('')
}

export async function GET() {
  const ownerId = await requireUserId()
  if (!ownerId) return fail('Please sign in.', 401)
  const db = await getSupabaseClient() as any

  let { data: invite } = await db.from('landlord_codes').select('code').eq('owner_id', ownerId).maybeSingle()
  if (!invite) {
    const { data, error } = await db.from('landlord_codes')
      .insert({ owner_id: ownerId, code: newCode() }).select('code').single()
    if (error || !data) return fail('Unable to create a tenant connection code.', 500)
    invite = data
  }

  const { data: links, error } = await db.from('tenant_links')
    .select('id,account_id,tenant_id,status,created_at')
    .eq('owner_id', ownerId).order('created_at', { ascending: false })
  if (error) return fail('Unable to load tenant connection requests.', 500)

  const results = await Promise.all((links ?? []).map(async (link: any) => {
    const [accountResult, tenantResult] = await Promise.all([
      db.from('tenant_accounts').select('name,email,phone').eq('id', link.account_id).maybeSingle(),
      link.tenant_id
        ? db.from('tenants').select('name,unit,property_name').eq('id', link.tenant_id).eq('owner_id', ownerId).maybeSingle()
        : Promise.resolve({ data: null }),
    ])
    return {
      id: link.id, status: link.status, requestedAt: link.created_at,
      account: accountResult.data, tenant: tenantResult.data,
    }
  }))
  return ok({ inviteCode: invite.code, requests: results })
}
