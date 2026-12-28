import type { NextRequest } from 'next/server'
import { getIssueById, updateIssue } from '@/lib/server/db'
import { fail, ok, readJson, requireSameOrigin, requireUserId } from '@/lib/server/http'
import { parseIssueUpdates } from '@/lib/server/validation'
import { db } from '@/lib/server/tenant'
import { notifyTenant } from '@/lib/server/tenant-features'

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!requireSameOrigin(request)) return fail('Invalid request origin.', 403)
  const userId = await requireUserId()
  if (!userId) return fail('Authentication required.', 401)
  const issue = await getIssueById(userId, (await params).id)
  if (!issue) return fail('Issue not found.', 404)
  return ok(issue)
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!requireSameOrigin(request)) return fail('Invalid request origin.', 403)
  const userId = await requireUserId()
  if (!userId) return fail('Authentication required.', 401)
  const input = parseIssueUpdates(await readJson(request))
  if (!input) return fail('Check the issue update.')

  const id = (await params).id
  const s = await db()
  const { data: before } = await s.from('issues').select('tenant_id, status, title')
    .eq('id', id).eq('owner_id', userId).maybeSingle()
  if (!before) return fail('Issue not found.', 404)
  const issue = await updateIssue(userId, id, input)
  if (!issue) return fail('Issue not found.', 404)

  if (input.status && input.status !== before.status) {
    const { data: links } = await s.from('tenant_links').select('id, account_id')
      .eq('owner_id', userId).eq('tenant_id', before.tenant_id).eq('status', 'approved')
    for (const link of links ?? []) {
      try {
        await notifyTenant(link.account_id, link.id, 'maintenance', 'Repair request updated', `"${before.title}" is now marked ${input.status}.`)
      } catch (error) { console.error('Tenant notification failed', error) }
    }
  }
  return ok(issue)
}
