import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { ErrorCodes } from '../../app/errors/error-codes';
import {
  deliverSignedWebhook,
  WebhookTargetBlockedError,
} from './webhook-delivery';

const PRODUCTION = { production: true };
const DEVELOPMENT = { production: false };

type Received = { headers: IncomingHttpHeaders; body: string };

async function startReceiver(options: {
  statusCode?: number;
  location?: string;
  hang?: boolean;
}) {
  const received: Received[] = [];
  const server: Server = createServer((req, res) => {
    if (options.hang) return; // never respond
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => (body += chunk));
    req.on('end', () => {
      received.push({ headers: req.headers, body });
      res.statusCode = options.statusCode ?? 200;
      if (options.location) res.setHeader('location', options.location);
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    port,
    received,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

const HEADERS = { 'content-type': 'application/json', 'x-aegora-event': 'x' };
const BODY = '{"event":"x"}';

describe('deliverSignedWebhook', () => {
  it('blocks a hostname that resolves to a private address (DNS rebinding)', async () => {
    await expect(
      deliverSignedWebhook({
        url: 'http://hooks.example.com/hook',
        headers: HEADERS,
        body: BODY,
        policy: DEVELOPMENT,
        resolve: async () => [{ address: '10.0.0.7', family: 4 }],
      }),
    ).rejects.toBeInstanceOf(WebhookTargetBlockedError);
  });

  it('blocks when any answer is private, even if another answer is public', async () => {
    await expect(
      deliverSignedWebhook({
        url: 'https://hooks.example.com/hook',
        headers: HEADERS,
        body: BODY,
        policy: PRODUCTION,
        resolve: async () => [
          { address: '93.184.216.34', family: 4 },
          { address: '127.0.0.1', family: 4 },
        ],
      }),
    ).rejects.toBeInstanceOf(WebhookTargetBlockedError);
  });

  it('refuses a production hostname that resolves to loopback', async () => {
    await expect(
      deliverSignedWebhook({
        url: 'https://hooks.example.com/hook',
        headers: HEADERS,
        body: BODY,
        policy: PRODUCTION,
        resolve: async () => [{ address: '127.0.0.1', family: 4 }],
      }),
    ).rejects.toBeInstanceOf(WebhookTargetBlockedError);
  });

  it('refuses an empty DNS answer', async () => {
    await expect(
      deliverSignedWebhook({
        url: 'http://hooks.example.com/hook',
        headers: HEADERS,
        body: BODY,
        policy: DEVELOPMENT,
        resolve: async () => [],
      }),
    ).rejects.toBeInstanceOf(WebhookTargetBlockedError);
  });

  it('delivers to a local receiver outside production, through the guarded lookup', async () => {
    const receiver = await startReceiver({});
    try {
      const result = await deliverSignedWebhook({
        url: `http://rebind.test:${receiver.port}/hook`,
        headers: HEADERS,
        body: BODY,
        policy: DEVELOPMENT,
        resolve: async () => [{ address: '127.0.0.1', family: 4 }],
      });

      expect(result.statusCode).toBe(200);
      expect(receiver.received).toHaveLength(1);
      expect(receiver.received[0].body).toBe(BODY);
      expect(receiver.received[0].headers['content-length']).toBe(
        String(Buffer.byteLength(BODY)),
      );
    } finally {
      await receiver.close();
    }
  });

  it('does not follow redirects, so a receiver cannot bounce to an internal address', async () => {
    const receiver = await startReceiver({
      statusCode: 302,
      location: 'http://169.254.169.254/latest/meta-data/',
    });
    try {
      const result = await deliverSignedWebhook({
        url: `http://127.0.0.1:${receiver.port}/hook`,
        headers: HEADERS,
        body: BODY,
        policy: DEVELOPMENT,
      });

      expect(result.statusCode).toBe(302);
      expect(receiver.received).toHaveLength(1);
    } finally {
      await receiver.close();
    }
  });

  it('times out a receiver that never answers', async () => {
    const receiver = await startReceiver({ hang: true });
    try {
      await expect(
        deliverSignedWebhook({
          url: `http://127.0.0.1:${receiver.port}/hook`,
          headers: HEADERS,
          body: BODY,
          policy: DEVELOPMENT,
          timeoutMs: 200,
        }),
      ).rejects.toThrow(/timed out/);
    } finally {
      await receiver.close();
    }
  });

  it('re-validates the stored URL, so a row created before a policy change is still refused', async () => {
    await expect(
      deliverSignedWebhook({
        url: 'http://hooks.example.com/hook',
        headers: HEADERS,
        body: BODY,
        policy: PRODUCTION,
      }),
    ).rejects.toMatchObject({ code: ErrorCodes.VALIDATION_ERROR });
  });
});
