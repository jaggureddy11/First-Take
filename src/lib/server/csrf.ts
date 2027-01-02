import { NextResponse } from "next/server";

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function getAllowedOrigins(req: Request): Set<string> {
  const allowed = new Set<string>();
  const host = req.headers.get("host")?.trim();
  const fwdHost = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const fwdProto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const urlObj = new URL(req.url);
  allowed.add(urlObj.origin.toLowerCase());
  if (host) {
    allowed.add(`http://${host}`.toLowerCase());
    allowed.add(`https://${host}`.toLowerCase());
  }
  if (fwdHost) {
    allowed.add(`https://${fwdHost}`.toLowerCase());
    if (fwdProto === "http") allowed.add(`http://${fwdHost}`.toLowerCase());
  }
  const envOrigins = process.env.FIRSTTAKE_ALLOWED_ORIGINS || "";
  for (const raw of envOrigins.split(",")) {
    const trimmed = raw.trim().toLowerCase().replace(/\/+$/, "");
    if (trimmed) allowed.add(trimmed);
  }
  return allowed;
}

/**
 * Checks Sec-Fetch-Site / Origin / Referer on state-changing requests to block CSRF
 * across sibling ports, subdomains, or Lax+POST form submissions.
 */
export function assertSameOrigin(req: Request): NextResponse | null {
  if (!MUTATING_METHODS.has(req.method.toUpperCase())) return null;

  const secFetchSite = req.headers.get("sec-fetch-site")?.toLowerCase();
  if (secFetchSite === "cross-site") {
    return NextResponse.json({ error: "Cross-site request blocked." }, { status: 403 });
  }

  const origin = req.headers.get("origin")?.trim().toLowerCase();
  const referer = req.headers.get("referer")?.trim();
  const allowed = getAllowedOrigins(req);

  if (origin && origin !== "null") {
    if (!allowed.has(origin)) {
      return NextResponse.json({ error: "Request origin not allowed." }, { status: 403 });
    }
    return null;
  }
  if (origin === "null") {
    return NextResponse.json({ error: "Request origin not allowed." }, { status: 403 });
  }
  if (referer) {
    try {
      const refOrigin = new URL(referer).origin.toLowerCase();
      if (!allowed.has(refOrigin)) {
        return NextResponse.json({ error: "Request referer not allowed." }, { status: 403 });
      }
    } catch {
      return NextResponse.json({ error: "Invalid request referer." }, { status: 403 });
    }
  }
  return null;
}

function isLoopbackIp(ip: string): boolean {
  const clean = ip.trim().toLowerCase();
  return clean === "127.0.0.1" || clean === "::1" || clean === "::ffff:127.0.0.1" || clean === "localhost";
}

function isLoopbackHost(host: string): boolean {
  const clean = host.trim().toLowerCase();
  if (!clean) return false;
  return /^(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?$/.test(clean);
}

/**
 * True only for direct loopback connections with zero external proxy/tunnel headers attached.
 * Note: Next.js 16 `next start` attaches loopback x-forwarded-for/host/proto internally, so
 * loopback-only values are accepted when no proxy/tunnel headers are present.
 */
export function isDirectLoopbackRequest(req: Request): boolean {
  if (process.env.FIRSTTAKE_REQUIRE_SETUP_CODE === "1") return false;
  const externalProxyHeaders = [
    "x-real-ip",
    "forwarded",
    "cf-connecting-ip",
    "cf-ray",
    "cf-visitor",
    "true-client-ip",
    "via",
    "tailscale-user-login",
    "x-original-forwarded-for",
  ];
  for (const h of externalProxyHeaders) {
    if (req.headers.get(h)) return false;
  }
  const host = req.headers.get("host") || "";
  if (!isLoopbackHost(host)) return false;

  const fwdHost = req.headers.get("x-forwarded-host");
  if (fwdHost && !fwdHost.split(",").every((h) => isLoopbackHost(h))) return false;

  const fwdProto = req.headers.get("x-forwarded-proto");
  if (fwdProto && !fwdProto.split(",").every((p) => p.trim().toLowerCase() === "http")) return false;

  const fwdFor = req.headers.get("x-forwarded-for");
  if (fwdFor && !fwdFor.split(",").every((ip) => isLoopbackIp(ip))) return false;

  return true;
}
