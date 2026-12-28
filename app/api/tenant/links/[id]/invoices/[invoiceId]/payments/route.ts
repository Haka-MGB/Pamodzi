import type { NextRequest } from 'next/server'
import { submitTenantPayment } from '@/lib/server/tenant-payments'

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; invoiceId: string }> },
) {
  const { id, invoiceId } = await params
  return submitTenantPayment(request, id, invoiceId)
}
