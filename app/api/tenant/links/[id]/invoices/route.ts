import type { NextRequest } from 'next/server'
import { fail, ok } from '@/lib/server/http'
import { db, findLink, requireAccount } from '@/lib/server/tenant'
import { loadTenantInvoices } from '@/lib/server/invoices'

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const account = await requireAccount(request)
  if (!account) return fail('Please sign in again.', 401)
  const found = await findLink(account.id, (await params).id)
  if (!found) return fail('This connection is not available.', 404)
  const { link, tenant } = found
  try {
    const invoices = await loadTenantInvoices(await db(), link.owner_id, tenant.id)
    const visible = link.status === 'ended'
      ? invoices.filter(invoice => new Date(invoice.issueDate ?? '') <= new Date(link.ended_at ?? ''))
      : invoices
    return ok({ invoices: visible })
  } catch {
    return fail('Unable to load invoices.', 500)
  }
}
