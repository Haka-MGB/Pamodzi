import crypto from 'crypto'
import type { NextRequest } from 'next/server'
import { fail, ok, readJson } from '@/lib/server/http'
import { db, findLink, requireAccount, today } from '@/lib/server/tenant'
import { cleanText } from '@/lib/server/validation'

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const account = await requireAccount(request)
  if (!account) return fail('Please sign in again.', 401)
  const found = await findLink(account.id, (await params).id)
  if (!found || found.link.status !== 'approved') return fail('You cannot send reports for this tenancy.', 403)
  const t = found.tenant

  const b = await readJson<Record<string, unknown>>(request)
  const title = cleanText(b?.title, 160)
  const priority = cleanText(b?.priority, 10)
  if (!title || !['urgent', 'high', 'medium', 'low'].includes(priority)) return fail('Add a title and priority.')

  const now = new Date().toISOString()
  const s = await db()
  const issueId = `i_${crypto.randomUUID()}`
  const { error } = await s.from('issues').insert({
    id: issueId, owner_id: t.owner_id, tenant_id: t.id, tenant: t.name,
    unit: `${t.unit} · ${t.property_name}`, title, description: cleanText(b?.description, 1000),
    category: cleanText(b?.category, 80) || 'General', priority, status: 'open', date: today(),
    icon: 'wrench', created_at: now, updated_at: now,
  })
  if (error) return error.code === '23505' ? fail('You already sent this report today.', 409) : fail('Unable to send the report.', 500)
  const { error: notificationError } = await s.from('notifications').insert({
    id: `n_${crypto.randomUUID()}`, owner_id: t.owner_id,
    type: priority === 'urgent' || priority === 'high' ? 'warning' : 'info',
    title: 'New tenant maintenance request',
    message: `${t.name}: ${title}`,
    time: 'Just now', read: false, link: '/maintenance',
    created_at: now, updated_at: now,
  })
  if (notificationError) console.error('Landlord maintenance notification failed', notificationError)
  return ok({ success: true, issueId }, { status: 201 })
}
