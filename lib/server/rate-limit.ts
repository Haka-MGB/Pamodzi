const buckets = new Map<string, { count: number; resetAt: number }>()

let callsSinceCleanup = 0

export function rateLimit(key: string, limit: number, windowMs: number) {
  const now = Date.now()

  // Bound memory use in long-lived Node processes. This remains an
  // instance-local limiter; production deployments need a shared store.
  callsSinceCleanup += 1
  if (callsSinceCleanup >= 500) {
    callsSinceCleanup = 0
    for (const [bucketKey, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(bucketKey)
    }
  }

  const current = buckets.get(key)

  if (!current || current.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs })
    return true
  }

  if (current.count >= limit) return false

  current.count += 1
  return true
}
