import { NextRequest, NextResponse } from 'next/server'

const tenantWebOrigins = new Set([
  'https://pamodzi-tenant.vercel.app',
  'http://localhost',
  'http://127.0.0.1',
])

function tenantWebOrigin(request: NextRequest) {
  const origin = request.headers.get('origin')
  if (!origin) return null

  try {
    const url = new URL(origin)
    const isLocal = url.hostname === 'localhost' || url.hostname === '127.0.0.1'
    const isTenantWeb = tenantWebOrigins.has(url.origin)
    return isTenantWeb || isLocal ? url.origin : null
  } catch {
    return null
  }
}

export function proxy(request: NextRequest) {
  const origin = tenantWebOrigin(request)
  const isPreflight = request.method === 'OPTIONS'
  const response = isPreflight ? new NextResponse(null, { status: 204 }) : NextResponse.next()

  if (origin) {
    response.headers.set('Access-Control-Allow-Origin', origin)
    response.headers.set('Vary', 'Origin')
  }
  if (isPreflight) {
    response.headers.set('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS')
    response.headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type')
    response.headers.set('Access-Control-Max-Age', '86400')
  }

  return response
}

export const config = {
  matcher: '/api/tenant/:path*',
}
