/**
 * Browser safeguards for a local demo with no authentication (D17, O19, O20).
 * They stop ordinary web pages from reaching the API; they do not identify
 * anyone, and any program on this machine can still call it.
 */
import type { IncomingMessage } from 'node:http';

/** The names the loopback listener answers to. */
const NAMES = ['127.0.0.1', 'localhost'] as const;
const HTTP_PORT = 80;

/** Sent with every response. The policy is what the built UI is served under. */
export const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'content-security-policy':
    "default-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
} as const;

/** Why a request was refused. Safe to log; the header values are not. */
export type Refusal = 'host' | 'origin' | 'cross_site';

/** Every value sent under a header name: Node keeps only the first `Host`. */
function valuesOf(request: IncomingMessage, name: string): string[] {
  const found: string[] = [];
  const raw = request.rawHeaders;
  for (let index = 0; index < raw.length; index += 2) {
    if (raw[index]?.toLowerCase() === name) found.push(raw[index + 1] ?? '');
  }
  return found;
}

/** `name:port`, and the bare name where a browser leaves the port out. */
const authorities = (port: number): string[] =>
  NAMES.flatMap((name) =>
    port === HTTP_PORT ? [`${name}:${String(port)}`, name] : [`${name}:${String(port)}`],
  );

const originOf = (authority: string) => `http://${authority.replace(/:80$/, '')}`;

/**
 * `devUiPort` is the development UI's port, whose proxy forwards the browser's
 * own `Origin`. Without it only the listener's own origin is accepted.
 */
export function createLocalGuard(devUiPort?: number) {
  const devOrigins = devUiPort === undefined ? [] : authorities(devUiPort).map(originOf);

  /** `api` is false only for pages, which other sites may link to. */
  return (request: IncomingMessage, api: boolean): Refusal | null => {
    // The port actually listened on; absent only for injected requests.
    const port = request.socket.localPort ?? HTTP_PORT;
    const [host, ...otherHosts] = valuesOf(request, 'host');
    if (host === undefined || otherHosts.length > 0 || !authorities(port).includes(host)) {
      return 'host';
    }
    const [origin, ...otherOrigins] = valuesOf(request, 'origin');
    if (
      origin !== undefined &&
      (otherOrigins.length > 0 || (origin !== originOf(host) && !devOrigins.includes(origin)))
    ) {
      return 'origin';
    }
    if (api && valuesOf(request, 'sec-fetch-site').includes('cross-site')) return 'cross_site';
    return null;
  };
}
