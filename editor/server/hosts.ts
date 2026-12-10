/**
 * The names the editor answers to. Always localhost. Listening on the network (`vo-studio editor --host`), also any IP
 * address, this machine's name and its `.local` name. And whatever `--allow-host` named: a DNS name for the machine, or
 * the name of a proxy in front of it.
 *
 * A request naming any other host is refused. That is what stops DNS rebinding: a web page whose own name was pointed
 * at this machine reaches the editor as same-origin, but under that name.
 */
import { X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { hostname } from 'node:os';

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

export type Hosts = {
  /** Listening on the network, not on localhost alone. */
  network: boolean;
  /** Names beyond localhost and IP addresses, for Vite's `server.allowedHosts` (Vite lets those two through itself). */
  names: string[];
  /** `name` is a host name as a Host header or a URL has it: lower case, an IPv6 address in brackets. */
  allowed: (name: string) => boolean;
};

export const isLoopback = (name: string) => LOOPBACK.has(name);

export const makeHosts = (opts: { network: boolean; extra: string[]; machine: string }): Hosts => {
  // As os.hostname() has it: `box`, or `box.lan` on some Linux machines, `Box.local` on a Mac. mDNS uses the first part.
  const machine = opts.machine.toLowerCase();
  const short = machine.split('.')[0];
  const names = [...new Set([...(opts.network && machine ? [machine, short, `${short}.local`] : []), ...opts.extra.map((h) => h.trim().toLowerCase()).filter(Boolean)])];
  return {
    network: opts.network,
    names,
    allowed: (name) => isLoopback(name) || names.includes(name) || (opts.network && isIP(name.replace(/^\[(.*)\]$/, '$1')) !== 0),
  };
};

/** An address `--host` may name that is still this machine only: for a proxy on it to reach. */
export const isLoopbackAddress = (address: string) => ['localhost', '127.0.0.1', '::1', '[::1]'].includes(address.toLowerCase());

/** The DNS names a certificate is for, as a browser that trusts it is pointed at them. Not a wildcard's: it names no one host. */
export const certNames = (pem: string | Buffer): string[] => {
  try {
    return (new X509Certificate(pem).subjectAltName ?? '').split(', ').flatMap((s) => /^DNS:([^*\s]+)$/.exec(s)?.[1] ?? []);
  } catch {
    return []; // not a certificate: Vite says so as it starts
  }
};

/**
 * As `vo-studio editor` started this server: `--host` sets VO_STUDIO_HOST, `--allow-host` VO_STUDIO_ALLOWED_HOSTS, and
 * `--cert` VO_STUDIO_CERT, whose names it answers to as well.
 */
const listen = process.env.VO_STUDIO_HOST;
const cert = process.env.VO_STUDIO_CERT;
export const HOSTS = makeHosts({
  network: !!listen && !isLoopbackAddress(listen),
  // `--host box` listens on the address `box` resolves to, and answers to that name.
  extra: [
    ...(process.env.VO_STUDIO_ALLOWED_HOSTS ?? '').split(','),
    ...(listen && listen !== 'true' && !isLoopbackAddress(listen) && !isIP(listen) ? [listen] : []),
    ...(cert ? certNames(readFileSync(cert)) : []),
  ],
  machine: hostname(),
});

/** A Host header's name and port: `box.local:5180`, `[::1]:5180`, `10.0.0.2`. Null if it is not one. */
export const parseHost = (header: string): { name: string; port?: number } | null => {
  const m = /^(\[[0-9a-fA-F:.]+\]|[^\s:/[\]@]+)(?::(\d{1,5}))?$/.exec(header);
  return m ? { name: m[1].toLowerCase(), ...(m[2] ? { port: Number(m[2]) } : {}) } : null;
};

/**
 * Whether a request to the API comes from the editor page, as the API's guard asks it. The Host must be one the editor
 * answers to, and so must an Origin, if the request names one. On a localhost name the port must be this server's too,
 * so a page another program serves on localhost is not taken for the editor. Under another name the port is not
 * checked, as a proxy in front (https on 443, say) listens on its own: there, a page on another port is stopped by the
 * header the API requires, which another origin cannot send without a preflight the API refuses.
 */
export const fromEditor = (hosts: Hosts, req: { host?: string; origin?: string; port: number }): boolean => {
  const host = parseHost(req.host ?? '');
  if (!host || !hosts.allowed(host.name) || (isLoopback(host.name) && host.port !== undefined && host.port !== req.port)) return false;
  if (req.origin === undefined) return true;
  let o: URL;
  try {
    o = new URL(req.origin);
  } catch {
    return false;
  }
  if (o.protocol !== 'http:' && o.protocol !== 'https:') return false;
  const name = o.hostname.toLowerCase();
  const port = Number(o.port) || (o.protocol === 'https:' ? 443 : 80);
  return hosts.allowed(name) && (!isLoopback(name) || port === req.port);
};
