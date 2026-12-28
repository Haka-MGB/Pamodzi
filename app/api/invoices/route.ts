import type { NextRequest } from 'next/server'
import { fail, ok, readJson, requireSameOrigin, requireUserId } from '@/lib/server/http'
import { db } from '@/lib/server/tenant'
import { createInvoice, loadLandlordInvoices, notifyLandlord, notifyTenantLinks } from '@/lib/server/invoices'
import { parseInvoiceInput } from '@/lib/server/validation'

export async function GET(request: NextRequest) {
  const ownerId = await requireUserId()
  if (!ownerId) return fail('Authentication required.', 401)
  const params = request.nextUrl.searchParams
  const tenantId = params.get('tenantId') ?? undefined
  const status = params.get('status') ?? undefined
  try {
    const invoices = await loadLandlordInvoices(await db(), ownerId, { tenantId, status })
    return ok({ invoices })
  } catch {
    return fail('Unable to load invoices.', 500)
  }
}

export async function POST(request: NextRequest) {
  if (!requireSameOrigin(request)) return fail('Invalid request origin.', 403)
  const ownerId = await requireUserId()
  if (!ownerId) return fail('Authentication required.', 401)
  const input = parseInvoiceInput(await readJson(request))
  if (!input) return fail('Check the invoice details.')
  const s = await db()
  try {
    const result = await createInvoice(s, ownerId, input)
    if ('error' in result && result.error) return fail(result.error, result.status)
    await notifyTenantLinks(
      s, ownerId, result.tenantId!, 'invoice', 'New invoice issued',
      `Your ${input.period} invoice of K ${(input.totalMinor / 100).toFixed(2)} is now available in the app.`,
      `invoice:${result.tenantId}:${input.period}`,
    )
    await notifyLandlord(s, ownerId, 'Invoice issued',
      `${result.tenantName}: ${input.period} invoice issued.`, '/invoices')
    return ok({ success: true, invoiceId: result.invoiceId, totalMinor: input.totalMinor }, { status: 201 })
  } catch (error) {
    console.error('Invoice creation failed', error)
    return fail('Unable to create the invoice.', 500)
  }
}
