import type { NextRequest } from 'next/server'
import { submitTenantPayment } from '@/lib/server/tenant-payments'

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  // The body may carry an optional invoiceId; amounts are capped against the
  // invoice's remaining balance server-side.
  return submitTenantPayment(request, (await params).id)
}
