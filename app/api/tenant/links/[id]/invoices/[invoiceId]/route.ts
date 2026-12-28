import type { NextRequest } from 'next/server'
import { fail, ok } from '@/lib/server/http'
import { db, findLink, requireAccount } from '@/lib/server/tenant'
import { loadTenantInvoices } from '@/lib/server/invoices'

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string; invoiceId: string }> }) {
  const account = await requireAccount(request)
  if (!account) return fail('Please sign in again.', 401)
  const { id, invoiceId } = await params
  const found = await findLink(account.id, id)
  if (!found) return fail('This connection is not available.', 404)
  const { link, tenant } = found
  try {
    const invoices = await loadTenantInvoices(await db(), link.owner_id, tenant.id)
    const invoice = invoices.find(item => item.id === invoiceId)
    if (!invoice) return fail('Invoice not found.', 404)
    return ok({ invoice })
  } catch {
    return fail('Unable to load the invoice.', 500)
  }
}
