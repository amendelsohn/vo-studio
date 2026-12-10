// The names the editor answers to, and which requests to the API count as from the editor page: on localhost alone, on
// the network (`--host`), and with names added (`--allow-host`). Run: node scripts/test.mjs editor/server/hosts.test
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { certNames, fromEditor, makeHosts, parseHost } from './hosts';

const local = makeHosts({ network: false, extra: [''], machine: 'Box' });
const lan = makeHosts({ network: true, extra: [], machine: 'Box' });
const proxied = makeHosts({ network: false, extra: ['Box.tail1234.ts.net', ' '], machine: 'Box' });

test('Host headers parse to a lower-case name and a port', () => {
  assert.deepEqual(parseHost('LocalHost:5180'), { name: 'localhost', port: 5180 });
  assert.deepEqual(parseHost('[::1]:5180'), { name: '[::1]', port: 5180 });
  assert.deepEqual(parseHost('192.168.1.20'), { name: '192.168.1.20' });
  assert.equal(parseHost(''), null);
  assert.equal(parseHost('a b'), null);
  assert.equal(parseHost('user@box'), null);
});

test('on localhost alone, only localhost names are answered', () => {
  for (const n of ['localhost', '127.0.0.1', '[::1]']) assert.ok(local.allowed(n), n);
  for (const n of ['box', 'box.local', '192.168.1.20', 'evil.example']) assert.ok(!local.allowed(n), n);
  assert.deepEqual(local.names, []);
});

test("on the network, IP addresses and the machine's own names are answered too, and no others", () => {
  for (const n of ['localhost', '192.168.1.20', '[fe80::1]', 'box', 'box.local']) assert.ok(lan.allowed(n), n);
  // A name an attacker pointed at this machine (DNS rebinding) is not one of them.
  for (const n of ['evil.example', 'box.evil.example', '192.168.1.20.nip.io']) assert.ok(!lan.allowed(n), n);
  assert.deepEqual(lan.names, ['box', 'box.local']);
});

test("the machine's first name is answered too, whatever form os.hostname() gives", () => {
  const mac = makeHosts({ network: true, extra: [], machine: 'Box.local' });
  const fqdn = makeHosts({ network: true, extra: [], machine: 'box.lan' });
  for (const n of ['box', 'box.local']) assert.ok(mac.allowed(n), n);
  for (const n of ['box', 'box.lan', 'box.local']) assert.ok(fqdn.allowed(n), n);
  assert.ok(!fqdn.allowed('box.evil'));
});

test('names added with --allow-host are answered without listening on the network', () => {
  assert.ok(proxied.allowed('box.tail1234.ts.net'));
  assert.ok(!proxied.allowed('100.64.0.1'));
  assert.deepEqual(proxied.names, ['box.tail1234.ts.net']);
});

test('the API answers the editor page on localhost, on its own port only', () => {
  const port = 5180;
  assert.ok(fromEditor(local, { host: 'localhost:5180', origin: 'http://localhost:5180', port }));
  assert.ok(fromEditor(local, { host: 'localhost', port }));
  // Another program on this machine, on another port.
  assert.ok(!fromEditor(local, { host: 'localhost:5180', origin: 'http://localhost:3000', port }));
  assert.ok(!fromEditor(local, { host: 'localhost:3000', port }));
  // DNS rebinding: the page's own name, pointed here.
  assert.ok(!fromEditor(local, { host: 'evil.example:5180', origin: 'http://evil.example:5180', port }));
  // Another site.
  assert.ok(!fromEditor(local, { host: 'localhost:5180', origin: 'https://evil.example', port }));
  assert.ok(!fromEditor(local, { host: 'localhost:5180', origin: 'null', port }));
  assert.ok(!fromEditor(local, { port }));
});

test('on the network, the API answers the page opened by address or by name', () => {
  const port = 5180;
  assert.ok(fromEditor(lan, { host: '192.168.1.20:5180', origin: 'http://192.168.1.20:5180', port }));
  assert.ok(fromEditor(lan, { host: 'box.local:5180', origin: 'https://box.local:5180', port }));
  assert.ok(!fromEditor(lan, { host: 'evil.example:5180', origin: 'http://evil.example:5180', port }));
  assert.ok(!fromEditor(lan, { host: '192.168.1.20:5180', origin: 'http://evil.example', port }));
});

test('behind a proxy, the API answers under its name whether or not the proxy passes the Host on', () => {
  const port = 5180;
  assert.ok(fromEditor(proxied, { host: 'box.tail1234.ts.net', origin: 'https://box.tail1234.ts.net', port }));
  assert.ok(fromEditor(proxied, { host: 'localhost:5180', origin: 'https://box.tail1234.ts.net', port }));
  assert.ok(!fromEditor(proxied, { host: 'localhost:5180', origin: 'https://other.tail1234.ts.net', port }));
});

// A self-signed certificate for box, box.local, *.wild.test and 192.168.1.230 (no key: only its names are read).
const CERT = [
  '-----BEGIN CERTIFICATE-----',
  'MIIDCjCCAfKgAwIBAgIUS/but0QFrJV3uaqm09CAG+Hz8kwwDQYJKoZIhvcNAQEL',
  'BQAwDjEMMAoGA1UEAwwDYm94MB4XDTI2MTIxMDE4MDczMloXDTI2MTIxMTE4MDcz',
  'MlowDjEMMAoGA1UEAwwDYm94MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKC',
  'AQEA9CtAR0BlyASztF7SuUnHmkXscOUK1pvEsZgSgbTWFjY7o6ehtxrptr/Ete34',
  'cT0GnjTQicB3MGxuQidZJjynfr7U09S3smGtYJ4F/HckqMVXE0FGpfzk/vjUfO7F',
  '/sUXcaFi+6GTwvrNgwD/BA5GoD2qolRctP8Lo8bHWU5K2BoR7cit8C9FTwa98+pm',
  'aSNLbpJk2AY89QBt1zH3FZ0gKH3rRfTX8axrVOGRQ2dgyWoHIW8u5YQcz/eDzfYU',
  '08BL/K8K3Wht27PEBe0mA4IJjsMwBRTTRhfwgLGXwiftfS0mtJKlojBT5yY1oNM6',
  'rHdqqPCbvaLqzoR6EG7B8JzkAwIDAQABo2AwXjAdBgNVHQ4EFgQU8pYiKfwsR08V',
  'AUs9xZ5fPL49w+cwDwYDVR0TAQH/BAUwAwEB/zAsBgNVHREEJTAjggNib3iCCWJv',
  'eC5sb2NhbIILKi53aWxkLnRlc3SHBMCoAeYwDQYJKoZIhvcNAQELBQADggEBAMes',
  'DzUfKUidUUsQkkYRBMqand+0BWBwZpPASh2i3X7TwUzH0je+fZB2BpJodO7W6FvZ',
  'pkwQ5FMQ09jYioayxVzUgShMUWmM+zrtpQH1BXEjAuHf+dmaWMOdCDmrU/aMt8lJ',
  'MBy1wrRArFdtr+C5cwB5+PZs8zEkYhInh1Ew5CG/+6Y2MOUa+voqbu+y2K3JuY38',
  'G05emety4n99S7+vNCnT5HHaYnc57Ierg8f/Z9yvK5sqmcUmuydyEfHwMj7QfOxz',
  'nRktXOLLjTZMl49ZfVklsr7MBQNFUg5A0uq9yWl/z5WSXq2qFUB78Pb0M8yp/qVa',
  'iHb/aCDdyWKbWAUC37M=',
  '-----END CERTIFICATE-----',
].join('\n');

test("--cert: the editor answers to the DNS names the certificate is for, not to a wildcard's", () => {
  assert.deepEqual(certNames(CERT), ['box', 'box.local']);
  assert.deepEqual(certNames('not a certificate'), []);
});
