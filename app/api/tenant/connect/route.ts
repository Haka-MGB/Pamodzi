import crypto from 'crypto'
import type { NextRequest } from 'next/server'
import { fail, ok, readJson } from '@/lib/server/http'
import { allow, cleanCode, db, requireAccount } from '@/lib/server/tenant'

export async function POST(request: NextRequest) {
  const account = await requireAccount(request)
  if (!account) return fail('Please sign in again.', 401)
  if (!(await allow(`connect:${account.id}`, 5))) return fail('Too many attempts. Try again shortly.', 429)
  const code = cleanCode((await readJson<{ code?: unknown }>(request))?.code)
  const s = await db()
  const { data: landlord } = await s.from('landlord_codes').select('owner_id').eq('code', code).maybeSingle()
  if (!landlord) return fail('That code is not valid. Ask your landlord for the current one.', 404)
  const { error } = await s.from('tenant_links').insert({ id: `tl_${crypto.randomUUID()}`, account_id: account.id, owner_id: landlord.owner_id })
  if (error) return error.code === '23505' ? fail('You already have a request waiting for this landlord.', 409) : fail('Unable to send the request.', 500)
  return ok({ success: true }, { status: 201 })
}
