import { NextRequest, NextResponse } from 'next/server'
import { getCurrentSession } from './session'
import { logRequest, logError } from './logger'

export type ApiResult<T> = NextResponse<T | { error: string }>

export function ok<T>(data: T, init?: ResponseInit) {
  return NextResponse.json(data, {
    ...init,
    headers: {
      'Cache-Control': 'no-store',
      ...init?.headers,
    },
  })
}

export function fail(message: string, status = 400) {
  return ok({ error: message }, { status })
}

export async function requireUserId() {
  const session = await getCurrentSession()
  return session?.userId ?? null
}

/**
 * Read JSON with an enforced streaming byte limit.
 * Content-Length is only an early rejection hint; the stream is always counted.
 */
export async function readJson<T>(request: NextRequest, limitBytes = 16_384): Promise<T | null> {
  const rawLength = request.headers.get('content-length')
  const contentLength = rawLength ? Number(rawLength) : null

  if (contentLength !== null && Number.isFinite(contentLength) && contentLength > limitBytes) {
    return null
  }

  const body = request.body
  if (!body) return null

  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let totalBytes = 0

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      totalBytes += value.byteLength

      if (totalBytes > limitBytes) {
        await reader.cancel()
        return null
      }

      chunks.push(value)
    }

    const bytes = new Uint8Array(totalBytes)
    let offset = 0
    for (const chunk of chunks) {
      bytes.set(chunk, offset)
      offset += chunk.byteLength
    }

    return JSON.parse(new TextDecoder().decode(bytes)) as T
  } catch (err) {
    logError(err, { operation: 'readJson', contentLength, limitBytes })
    return null
  } finally {
    reader.releaseLock()
  }
}

/**
 * Reject cross-origin mutations. Browser requests must provide an Origin or
 * Referer that exactly matches the request origin. Missing headers fail closed.
 */
export function requireSameOrigin(request: NextRequest) {
  try {
    const requestId = logRequest(request)
    if (requestId) {
      Object.defineProperty(request, 'requestId', { value: requestId })
    }
  } catch {
    // Logging must never block a request.
  }

  const originHeader = request.headers.get('origin')
  const refererHeader = request.headers.get('referer')
  const source = originHeader || refererHeader

  // Safe reads may be issued by non-browser clients without Origin/Referer.
  // Unsafe methods must provide one so cookie-authenticated writes fail closed.
  if (!source) return ['GET', 'HEAD', 'OPTIONS'].includes(request.method.toUpperCase())

  try {
    return new URL(source).origin === request.nextUrl.origin
  } catch (err) {
    logError(err, { operation: 'requireSameOrigin' })
    return false
  }
}

/**
 * Wraps an API route handler with error handling and logging
 */
export function withErrorHandling<T>(
  handler: (request: NextRequest, context: T) => Promise<NextResponse>
) {
  return async (request: NextRequest, context: T): Promise<NextResponse> => {
    try {
      return await handler(request, context)
    } catch (error) {
      logError(error, {
        method: request.method,
        url: request.url,
        operation: 'apiRouteHandler'
      })

      const message = process.env.NODE_ENV === 'development' && error instanceof Error
        ? error.message
        : 'An unexpected error occurred. Please try again.'

      return fail(message, 500)
    }
  }
}
