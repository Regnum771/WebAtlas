import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * TRUST_PROXY decides whose X-Forwarded-For becomes req.ip, the per-address rate limit's key.
 * `config` is parsed at import, so each case loads the server afresh with its own environment.
 */
async function clientIp(trustProxy: string | undefined, forwardedFor: string): Promise<string> {
  vi.resetModules();
  if (trustProxy === undefined) delete process.env.TRUST_PROXY;
  else process.env.TRUST_PROXY = trustProxy;
  const { buildApp } = await import('../server');
  const app = buildApp();
  app.get('/__ip', async (req) => ({ ip: req.ip }));
  try {
    await app.ready();
    // inject() connects from 127.0.0.1, like the edge nginx on the same host.
    const res = await app.inject({ method: 'GET', url: '/__ip', headers: { 'x-forwarded-for': forwardedFor } });
    return res.json().ip;
  } finally {
    await app.close();
    const { closePool } = await import('../db/pool');
    await closePool();
  }
}

afterEach(() => { delete process.env.TRUST_PROXY; });

describe('TRUST_PROXY', () => {
  it('unset: ignores X-Forwarded-For, the client is the socket address', async () => {
    expect(await clientIp(undefined, '203.0.113.7')).toBe('127.0.0.1');
  });

  it('loopback: believes the local nginx, so each visitor gets their own address', async () => {
    expect(await clientIp('loopback', '203.0.113.7')).toBe('203.0.113.7');
  });

  it('loopback: takes the hop nginx added, not an address a client wrote in front of it', async () => {
    expect(await clientIp('loopback', '198.51.100.9, 203.0.113.7')).toBe('203.0.113.7');
  });
});
