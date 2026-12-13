import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { guardedGet } from './guarded-get';

describe('guardedGet', () => {
  let server: Server;
  let base: string;

  beforeAll((done) => {
    server = createServer((req, res) => {
      if (req.url === '/redirect') {
        res.writeHead(302, { location: 'http://127.0.0.1/secret' }).end();
        return;
      }
      if (req.url === '/big') {
        res
          .writeHead(200, { 'content-type': 'text/plain' })
          .end('x'.repeat(100));
        return;
      }
      if (req.url === '/trickle') {
        res.writeHead(200);
        const timer = setInterval(() => res.write('x'), 20);
        res.on('close', () => clearInterval(timer));
        return;
      }
      res.writeHead(402, { 'PAYMENT-REQUIRED': 'abc' }).end('pay');
    }).listen(0, '127.0.0.1', () => {
      base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      done();
    });
  });
  afterAll((done) => {
    server.close(done);
  });

  const get = (path: string, maxBytes = 1000) =>
    guardedGet({ url: `${base}${path}`, production: false, maxBytes });

  it('returns status, lower-cased headers and body', async () => {
    const res = await get('/');
    expect(res.status).toBe(402);
    expect(res.headers['payment-required']).toBe('abc');
    expect(res.body.toString()).toBe('pay');
    expect(res.truncated).toBe(false);
  });

  it('does not follow redirects', async () => {
    expect((await get('/redirect')).status).toBe(302);
  });

  it('stops reading past the cap', async () => {
    const res = await get('/big', 10);
    expect(res.truncated).toBe(true);
    expect(res.body.length).toBe(10);
  });

  it('gives up on a response that only trickles', async () => {
    await expect(
      guardedGet({
        url: `${base}/trickle`,
        production: false,
        maxBytes: 100_000,
        timeoutMs: 200,
      }),
    ).rejects.toThrow();
  });

  it('refuses loopback and http in production', async () => {
    await expect(
      guardedGet({ url: `${base}/`, production: true, maxBytes: 10 }),
    ).rejects.toThrow();
  });

  it('refuses a host that resolves to a private address', async () => {
    await expect(
      guardedGet({
        url: 'https://service.example/',
        production: true,
        maxBytes: 10,
        resolve: () => Promise.resolve([{ address: '10.0.0.5', family: 4 }]),
      }),
    ).rejects.toThrow('blocked address');
  });
});
