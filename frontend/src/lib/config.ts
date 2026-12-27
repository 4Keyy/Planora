const DEFAULT_API_BASE_URL = "http://localhost:5132"
const configuredApiBaseUrl =
  process.env.NEXT_PUBLIC_API_URL ||
  process.env.NEXT_PUBLIC_API_GATEWAY_URL

// Opt-in escape hatch: send every browser-side API + realtime call to the frontend's OWN
// origin, letting the `rewrites()` in next.config.js proxy them on to the gateway.
// Cross-origin calls to the gateway's port are the fragile part of a local run: the page on
// :3000 loads fine while requests to :5132 hang for the full axios timeout, because a browser
// extension, a polluted localhost cookie jar (cookies ignore ports) or a VPN/proxy treats the
// two ports differently. Same-origin removes the preflight and the second host entirely, so
// only one port is ever touched. Server-side rendering is unaffected — there is no window, so
// SSR keeps calling the gateway directly.
const forceSameOriginApi = process.env.NEXT_PUBLIC_API_SAME_ORIGIN === "1"

function isLocalNetworkHost(hostname: string): boolean {
  if (hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1") {
    return true
  }

  const parts = hostname.split(".").map((part) => Number(part))
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return false
  }

  const [first, second] = parts
  return first === 10 ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168)
}

function normalizeApiBaseUrl(value: string | undefined) {
  if (!value) return undefined

  try {
    const url = new URL(value)
    if (url.protocol !== "http:" && url.protocol !== "https:") return undefined
    if (url.pathname !== "/" || url.search || url.hash) return undefined
    return url
  } catch {
    return undefined
  }
}

// The build setting is constant. Read the browser location at call time.
const configured = normalizeApiBaseUrl(configuredApiBaseUrl)

export function getApiBaseUrl(): string {
  if (typeof window === "undefined") return configured?.origin ?? DEFAULT_API_BASE_URL
  if (forceSameOriginApi) return window.location.origin

  const { hostname, protocol, origin } = window.location
  if (!configured) return `${protocol}//${hostname}:5132`
  if (configured.hostname === hostname || !isLocalNetworkHost(configured.hostname)) {
    return configured.origin
  }

  // Match a LAN viewer's host for CSRF cookies. A public tunnel reaches a local
  // gateway through Next rewrites on its own origin instead.
  return isLocalNetworkHost(hostname) ? `${configured.protocol}//${hostname}:5132` : origin
}
