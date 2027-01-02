// Email verification is off until a sending domain is set up.
// Set REQUIRE_EMAIL_VERIFICATION=true to turn it back on.
export function emailVerificationRequired() {
  return process.env.REQUIRE_EMAIL_VERIFICATION === 'true'
}
