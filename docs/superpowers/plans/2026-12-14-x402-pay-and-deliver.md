# x402 Pay and Deliver (Part 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An agent buys from a third-party x402 service on Base Sepolia: Aegora checks the request against policy, pays in test USDC, returns the service's response and issues a receipt.

**Architecture:** A paid service gains an endpoint URL and a price limit. In `inprocess` manager mode, a router `PaymentPort` sends URL services to a new adapter that calls the service, signs exactly what was approved, and decides `SETTLED`/`FAILED` from the chain. A gate refuses unpayable requests before the budget is claimed. Everything else takes today's path.

**Tech Stack:** NestJS 12, Prisma 7, `@x402/core` / `@x402/evm` 2.30, viem, Jest.

**Spec:** `docs/superpowers/specs/2026-12-13-x402-pay-and-deliver-design.md`

## Global Constraints

- Base Sepolia only: network `eip155:84532`, chain id `84532`.
- USDC only: `0x036CbD53842c5426634e7929541eC2318f3dCF7e`, token `name` `USDC`, `version` `2`, asset symbol `USDC`.
- x402 version 2, `exact` scheme, EIP-3009. `maxTimeoutSeconds` at most 600.
- `GET` to the registered URL only. No agent-supplied parameters or bodies.
- Response body stored only when text or JSON and at most 256 KB.
- Settle waits at most 30 seconds for the chain.
- Only Owner and Admin create or resume a URL service (`providers:write-url-service`).
- Never log or store the private key or the payment signature.
- Money is compared as `BigInt` base units.
- Never weaken an existing test. Do not push or merge without being asked.
- No `Co-Authored-By` or AI attribution in commits or PRs.

## Before Task 1

Start from the current `main`, which has automatic reconciliation (#65) and trust evidence (#66):

```bash
git fetch origin
git switch -c feat/x402-pay-and-deliver origin/main
git checkout docs/x402-pay-and-deliver-spec -- docs/superpowers
git commit -m "docs: x402 pay and deliver spec and plan"
npm ci && npm test
```

Expected: all tests pass. If they do not, stop and report. Check `git worktree list` first: other sessions work in this repository.

## File Structure

| File | Responsibility |
|---|---|
| `src/infrastructure/http/outbound-url-policy.ts` | Blocked address list (moved from webhooks) |
| `src/infrastructure/http/guarded-lookup.ts` | DNS check at connect time (moved from webhooks) |
| `src/infrastructure/http/guarded-get.ts` | Capped, no-redirect `GET` |
| `src/modules/payments/domain/x402-service.ts` | Constants, option selection, chain outcome |
| `src/modules/payments/ports/x402-attempt.repository.ts` | One attempt per payment request |
| `src/modules/payments/ports/x402-service.ports.ts` | Catalog, client, signer, chain reader |
| `src/modules/payments/infrastructure/x402-*.ts` | Implementations, adapter, router, gate |
| `src/modules/payments/x402-services.service.ts` | Quote and delivery use cases |

---

### Task 1: Shared outbound guard and capped GET

**Files:**
- Create: `src/infrastructure/http/outbound-url-policy.ts`, `guarded-lookup.ts`, `guarded-get.ts`, `guarded-get.spec.ts`
- Modify: `src/modules/webhooks/webhook-url-policy.ts`, `src/modules/webhooks/webhook-delivery.ts`

**Interfaces:**
- Produces: `isBlockedAddress(address: string, options: { allowLoopback: boolean }): boolean`
- Produces: `guardedGet(input: { url: string; headers?: Record<string,string>; production: boolean; timeoutMs?: number; maxBytes: number; resolve?: HostResolver }): Promise<GuardedResponse>` where `GuardedResponse = { status: number; headers: Record<string,string>; body: Buffer; truncated: boolean }`

- [ ] **Step 1: Write the failing test** (`guarded-get.spec.ts`)

```ts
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
        res.writeHead(200, { 'content-type': 'text/plain' }).end('x'.repeat(100));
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
```

- [ ] **Step 2: Run it** — `npm test -- guarded-get` → FAIL, module not found.

- [ ] **Step 3: Move the address code**

Move `Family`, `NON_PUBLIC`, `LOOPBACK`, `familyOf`, `IPV4_MAPPED` and `isBlockedAddress` unchanged from `webhook-url-policy.ts` into `outbound-url-policy.ts`. In `webhook-url-policy.ts` add:

```ts
import { isIP } from 'node:net';
import { isBlockedAddress } from '../../infrastructure/http/outbound-url-policy';
export { isBlockedAddress };
```

Move `HostResolver`, `defaultResolver` and `guardedLookup` from `webhook-delivery.ts` into `guarded-lookup.ts`, exporting all three plus:

```ts
export class BlockedTargetError extends Error {
  constructor() {
    super('Host resolves to a blocked address');
    this.name = 'BlockedTargetError';
  }
}
```

`guardedLookup` takes a third argument `makeError: () => Error = () => new BlockedTargetError()`. `webhook-delivery.ts` keeps `WebhookTargetBlockedError` and passes `() => new WebhookTargetBlockedError()`; re-export `HostResolver` from it.

- [ ] **Step 4: Implement `guarded-get.ts`**

```ts
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import {
  defaultResolver,
  guardedLookup,
  type HostResolver,
} from './guarded-lookup';
import { isBlockedAddress } from './outbound-url-policy';

export type GuardedResponse = {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
  truncated: boolean;
};

/** Throws unless the URL may be called. Never echo the URL: it can hold tokens. */
export function parseOutboundUrl(raw: string, production: boolean): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('URL must be absolute');
  }
  const okProtocol =
    url.protocol === 'https:' || (!production && url.protocol === 'http:');
  if (!okProtocol) throw new Error('URL must use https');
  if (url.username || url.password) {
    throw new Error('URL must not contain credentials');
  }
  const host = url.hostname.replace(/^\[(.*)\]$/, '$1').toLowerCase();
  if (isIP(host) && isBlockedAddress(host, { allowLoopback: !production })) {
    throw new Error('URL targets a blocked address');
  }
  if (production && (host === 'localhost' || host.endsWith('.localhost'))) {
    throw new Error('URL targets a blocked address');
  }
  return url;
}

export async function guardedGet(input: {
  url: string;
  headers?: Record<string, string>;
  production: boolean;
  timeoutMs?: number;
  maxBytes: number;
  resolve?: HostResolver;
}): Promise<GuardedResponse> {
  const url = parseOutboundUrl(input.url, input.production);
  const send = url.protocol === 'https:' ? httpsRequest : httpRequest;

  return new Promise((resolve, reject) => {
    const req = send(
      {
        protocol: url.protocol,
        hostname: url.hostname.replace(/^\[(.*)\]$/, '$1'),
        port: url.port || undefined,
        path: `${url.pathname}${url.search}`,
        method: 'GET',
        headers: input.headers,
        // A 402 offering many options can exceed Node's 16 KB default.
        maxHeaderSize: 65_536,
        lookup: guardedLookup(
          input.resolve ?? defaultResolver,
          !input.production,
        ),
        timeout: input.timeoutMs ?? 10_000,
      },
      (response) => {
        const chunks: Buffer[] = [];
        let size = 0;
        const headers: Record<string, string> = {};
        for (const [key, value] of Object.entries(response.headers)) {
          if (typeof value === 'string') headers[key] = value;
        }
        const done = (truncated: boolean) =>
          resolve({
            status: response.statusCode ?? 0,
            headers,
            body: Buffer.concat(chunks).subarray(0, input.maxBytes),
            truncated,
          });
        response.on('data', (chunk: Buffer) => {
          chunks.push(chunk);
          size += chunk.length;
          if (size > input.maxBytes) {
            done(true);
            req.destroy();
          }
        });
        response.on('end', () => done(false));
        response.on('error', reject);
      },
    );
    req.on('timeout', () => req.destroy(new Error('Request timed out')));
    req.on('error', reject);
    req.end();
  });
}
```

- [ ] **Step 5: Run** — `npm test -- guarded-get webhook` → PASS, including the existing webhook specs unchanged.
- [ ] **Step 6: Commit** — `git add src/infrastructure/http src/modules/webhooks && git commit -m "refactor(http): share the outbound address guard and add a capped GET"`

---

### Task 2: URL services, permission and migration

**Files:**
- Modify: `prisma/schema.prisma`, `src/modules/identity/workspace-permissions.ts`, `src/modules/providers/{domain/provider.ts,ports/provider.repository.ts,providers.service.ts,providers.controller.ts,dto/create-service.dto.ts,dto/provider-response.dto.ts,infrastructure/prisma-provider.repository.ts,infrastructure/in-memory-provider.repository.ts}`
- Create: `prisma/migrations/<generated>_add_x402_url_services/`
- Test: `src/modules/providers/providers.service.spec.ts`

**Interfaces:**
- Produces: `PaidServiceRecord.endpointUrl: string | null`, `.maxPriceBaseUnits: string | null`
- Produces: `WorkspacePermissions.PROVIDERS_WRITE_URL_SERVICE = 'providers:write-url-service'`
- Produces: `ProvidersService.findUrlService(workspaceId: string, key: string): Promise<{ service: PaidServiceRecord; providerActive: boolean } | null>` (null when not a URL service; any status)

- [ ] **Step 1: Write the failing tests** (append inside the existing `describe`)

```ts
  describe('URL services', () => {
    const urlService = {
      name: 'FX',
      payTo: '0x00000000000000000000000000000000000000a1',
      network: 'eip155:84532',
      endpointUrl: 'https://service.example/rates',
      maxPriceBaseUnits: '5000',
    };
    const developer = 'user-dev';

    async function provider() {
      workspaceAccess.seed({ workspaceId, userSubject: developer, role: 'DEVELOPER' });
      return service.createProvider({ workspaceId, userSubject, name: 'Acme', verified: true });
    }

    it('lets an owner create one', async () => {
      const p = await provider();
      const paid = await service.createService({
        ...urlService, workspaceId, userSubject, providerId: p.id, externalKey: 'fx',
      });
      expect(paid.endpointUrl).toBe(urlService.endpointUrl);
      expect(paid.maxPriceBaseUnits).toBe('5000');
      expect((await service.findUrlService(workspaceId, 'fx'))?.providerActive).toBe(true);
    });

    it('refuses a developer for create and resume, but allows pause', async () => {
      const p = await provider();
      await expect(
        service.createService({
          ...urlService, workspaceId, userSubject: developer, providerId: p.id, externalKey: 'fx',
        }),
      ).rejects.toMatchObject({ code: ErrorCodes.WORKSPACE_ROLE_DENIED });
      expect(await service.listServices(workspaceId, userSubject)).toHaveLength(0);

      const paid = await service.createService({
        ...urlService, workspaceId, userSubject, providerId: p.id, externalKey: 'fx',
      });
      await service.pauseService({ workspaceId, userSubject: developer, serviceId: paid.id });
      await expect(
        service.resumeService({ workspaceId, userSubject: developer, serviceId: paid.id }),
      ).rejects.toMatchObject({ code: ErrorCodes.WORKSPACE_ROLE_DENIED });
    });

    it.each([
      [{ maxPriceBaseUnits: undefined }],
      [{ endpointUrl: undefined }],
      [{ network: 'eip155:8453' }],
      [{ endpointUrl: 'ftp://service.example/x' }],
      [{ endpointUrl: 'https://10.0.0.1/x' }],
      [{ maxPriceBaseUnits: '0' }],
    ])('rejects %j', async (patch) => {
      const p = await provider();
      await expect(
        service.createService({
          ...urlService, ...patch, workspaceId, userSubject, providerId: p.id, externalKey: 'fx',
        }),
      ).rejects.toMatchObject({ code: ErrorCodes.VALIDATION_ERROR });
    });
  });
```

- [ ] **Step 2: Run** — `npm test -- providers.service` → FAIL.

- [ ] **Step 3: Schema and migration**

In `model PaidService`, after `category`:

```prisma
  /// x402 endpoint. Set with maxPriceBaseUnits, or neither. Never edited.
  endpointUrl       String? @map("endpoint_url")
  maxPriceBaseUnits String? @map("max_price_base_units")
```

After the model:

```prisma
/// One x402 attempt per payment request. A row without a nonce is closed: nothing was or will be sent.
model X402Attempt {
  paymentRequestId String    @id @map("payment_request_id")
  payerAddress     String?   @map("payer_address")
  nonce            String?
  validBefore      DateTime? @map("valid_before")
  httpStatus       Int?      @map("http_status")
  contentType      String?   @map("content_type")
  responseBody     String?   @map("response_body")
  responseHash     String?   @map("response_hash")
  deliveryError    String?   @map("delivery_error")
  settlementTx     String?   @map("settlement_tx")
  createdAt        DateTime  @default(now()) @map("created_at")

  @@map("x402_attempts")
}
```

Run: `npm run prisma:migrate:dev -- --name add_x402_url_services`. Check the SQL only adds two nullable columns and one table.

- [ ] **Step 4: Permission** — add `PROVIDERS_WRITE_URL_SERVICE: 'providers:write-url-service',` to `WorkspacePermissions`, and add it to `ALL_READ_WRITE_LIFECYCLE` and `ROLE_PERMISSIONS.ADMIN`. Do not add it to `API_KEY_GRANTABLE_PERMISSIONS`.

- [ ] **Step 5: Record, ports, repositories**

Add `endpointUrl: string | null; maxPriceBaseUnits: string | null;` to `PaidServiceRecord`, and `endpointUrl?: string | null; maxPriceBaseUnits?: string | null;` to `CreatePaidServiceInput`. In both repositories' `createService` set `endpointUrl: input.endpointUrl ?? null, maxPriceBaseUnits: input.maxPriceBaseUnits ?? null`; in Prisma `toService` add both to the parameter type and the returned object.

- [ ] **Step 6: Service rules**

Add `endpointUrl?: string; maxPriceBaseUnits?: string;` to the `createService` command, pass both to the repository, and insert after the `assertCan`:

```ts
    if (command.endpointUrl !== undefined || command.maxPriceBaseUnits !== undefined) {
      await this.workspaceAccess.assertCan(
        command.userSubject,
        command.workspaceId,
        WorkspacePermissions.PROVIDERS_WRITE_URL_SERVICE,
      );
      assertUrlService(command);
    }
```

Bottom of the file:

```ts
function assertUrlService(command: {
  endpointUrl?: string;
  maxPriceBaseUnits?: string;
  network: string;
}): void {
  const invalid = (message: string) =>
    new AppError(ErrorCodes.VALIDATION_ERROR, message, 400);
  const { endpointUrl, maxPriceBaseUnits, network } = command;
  if (!endpointUrl || !maxPriceBaseUnits) {
    throw invalid('Set both endpointUrl and maxPriceBaseUnits, or neither');
  }
  if (network !== 'eip155:84532') {
    throw invalid('A URL service must use network eip155:84532');
  }
  if (!/^[1-9]\d*$/.test(maxPriceBaseUnits)) {
    throw invalid('maxPriceBaseUnits must be a positive integer');
  }
  try {
    parseOutboundUrl(endpointUrl, process.env.NODE_ENV === 'production');
  } catch (error) {
    throw invalid(`endpointUrl: ${(error as Error).message}`);
  }
}
```

In `setServiceStatus`, after the `PROVIDERS_WRITE` check:

```ts
    if (status === ServiceStatuses.ACTIVE) {
      const current = await this.providers.findServiceById(
        command.workspaceId,
        command.serviceId,
      );
      if (current?.endpointUrl) {
        await this.workspaceAccess.assertCan(
          command.userSubject,
          command.workspaceId,
          WorkspacePermissions.PROVIDERS_WRITE_URL_SERVICE,
        );
      }
    }
```

New internal method (no RBAC; callers authorize first):

```ts
  async findUrlService(
    workspaceId: string,
    key: string,
  ): Promise<{ service: PaidServiceRecord; providerActive: boolean } | null> {
    const service = await this.findServiceByKey(workspaceId, key.trim());
    if (!service?.endpointUrl) return null;
    const provider = await this.providers.findProviderById(
      workspaceId,
      service.providerId,
    );
    return {
      service,
      providerActive: provider?.status === ProviderStatuses.ACTIVE,
    };
  }
```

- [ ] **Step 7: HTTP** — in `CreatePaidServiceDto` add:

```ts
  @ApiPropertyOptional({ example: 'https://service.example/rates' })
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  endpointUrl?: string;

  @ApiPropertyOptional({ example: '5000', description: 'Highest price in USDC base units' })
  @IsOptional()
  @IsString()
  @Matches(/^[1-9]\d{0,38}$/)
  maxPriceBaseUnits?: string;
```

Pass both in `ProvidersController.createService`. Add to `PaidServiceResponseDto` two `@ApiProperty({ nullable: true, type: String })` fields and return them in `toPaidServiceResponse`.

- [ ] **Step 8: Run** — `npm test && npm run test:e2e && npm run typecheck` → PASS. Fix any test fixture that now misses the two record fields by setting them to `null`.
- [ ] **Step 9: Commit** — `git commit -am "feat(providers): URL services that only Owner or Admin can create or resume"` (add the new migration first).

---

### Task 3: Option selection and real signing

**Files:**
- Create: `src/modules/payments/domain/x402-service.ts`, `x402-service.spec.ts`, `src/modules/payments/infrastructure/x402-signer.ts`, `x402-signer.spec.ts`
- Modify: `src/modules/payments/infrastructure/x402-sandbox-settlement.ts`

**Interfaces:**
- Produces: constants `X402_NETWORK`, `X402_USDC`, `X402_USDC_EXTRA`, `MAX_BODY_BYTES`
- Produces: `selectRequirement(required: PaymentRequired, expected: { payTo: string; maxPrice: string; amount?: string }): { requirement: PaymentRequirements } | { reason: string }`
- Produces: `classifyAttempt(state: { used: boolean; blockTime: Date }, validBefore: Date): 'SETTLED' | 'FAILED' | 'UNKNOWN'`
- Produces: `signX402Payment(privateKey: `0x${string}`, required: PaymentRequired): Promise<{ header: string; payerAddress: string; nonce: string; validBefore: Date }>`

- [ ] **Step 1: Failing tests** (`x402-service.spec.ts`)

```ts
import { classifyAttempt, selectRequirement, X402_USDC } from './x402-service';

const good = {
  scheme: 'exact',
  network: 'eip155:84532' as const,
  asset: X402_USDC,
  amount: '1000',
  payTo: '0x00000000000000000000000000000000000000A1',
  maxTimeoutSeconds: 600,
  extra: { name: 'USDC', version: '2', invoiceId: 'i1' },
};
const offer = (...accepts: (typeof good)[]) => ({
  x402Version: 2,
  resource: { url: 'https://service.example/rates' },
  accepts,
});
const expected = {
  payTo: '0x00000000000000000000000000000000000000a1',
  maxPrice: '5000',
  amount: '1000',
};

describe('selectRequirement', () => {
  it('skips a mainnet option listed first and keeps the extra fields', () => {
    const mainnet = { ...good, network: 'eip155:8453' as never };
    expect(selectRequirement(offer(mainnet, good), expected)).toEqual({
      requirement: good,
    });
  });

  it.each([
    ['network', { network: 'eip155:8453' }],
    ['asset', { asset: '0x0000000000000000000000000000000000000001' }],
    ['scheme', { scheme: 'upto' }],
    ['payTo', { payTo: '0x00000000000000000000000000000000000000b2' }],
    ['amount', { amount: '1001' }],
    ['timeout', { maxTimeoutSeconds: 601 }],
    ['token name', { extra: { name: 'USD Coin', version: '2' } }],
    ['permit2', { extra: { name: 'USDC', version: '2', assetTransferMethod: 'permit2' } }],
  ])('refuses a wrong %s', (_label, patch) => {
    const result = selectRequirement(offer({ ...good, ...patch } as typeof good), expected);
    expect(result).toHaveProperty('reason');
  });

  it('refuses a price above the limit', () => {
    expect(
      selectRequirement(offer({ ...good, amount: '6000' }), { ...expected, amount: undefined }),
    ).toHaveProperty('reason');
  });

  it('refuses x402 version 1', () => {
    expect(selectRequirement({ ...offer(good), x402Version: 1 }, expected)).toHaveProperty('reason');
  });
});

describe('classifyAttempt', () => {
  const validBefore = new Date('2026-12-14T00:10:00Z');
  const before = new Date('2026-12-14T00:05:00Z');
  it('follows the chain', () => {
    expect(classifyAttempt({ used: true, blockTime: before }, validBefore)).toBe('SETTLED');
    expect(classifyAttempt({ used: false, blockTime: before }, validBefore)).toBe('UNKNOWN');
    expect(classifyAttempt({ used: false, blockTime: validBefore }, validBefore)).toBe('FAILED');
  });
});
```

`x402-signer.spec.ts`:

```ts
import { decodePaymentSignatureHeader } from '@x402/core/http';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { X402_USDC, X402_USDC_EXTRA } from '../domain/x402-service';
import { signX402Payment } from './x402-signer';

it('signs a real EIP-3009 payload for test USDC', async () => {
  const key = generatePrivateKey();
  const signed = await signX402Payment(key, {
    x402Version: 2,
    resource: { url: 'https://service.example/rates' },
    accepts: [
      {
        scheme: 'exact',
        network: 'eip155:84532',
        asset: X402_USDC,
        amount: '1000',
        payTo: '0x00000000000000000000000000000000000000a1',
        maxTimeoutSeconds: 300,
        extra: { ...X402_USDC_EXTRA },
      },
    ],
  });
  expect(signed.payerAddress).toBe(privateKeyToAccount(key).address);
  expect(signed.nonce).toMatch(/^0x[0-9a-fA-F]{64}$/);
  expect(signed.validBefore.getTime()).toBeGreaterThan(Date.now());
  expect(decodePaymentSignatureHeader(signed.header).accepted.amount).toBe('1000');
});
```

- [ ] **Step 2: Run** — `npm test -- x402-s` → FAIL.

- [ ] **Step 3: Implement** `domain/x402-service.ts`

```ts
import type { PaymentRequired, PaymentRequirements } from '@x402/core/types';

export const X402_NETWORK = 'eip155:84532';
export const X402_USDC = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';
export const X402_USDC_EXTRA = { name: 'USDC', version: '2' } as const;
export const MAX_TIMEOUT_SECONDS = 600;
export const MAX_BODY_BYTES = 256 * 1024;

export function selectRequirement(
  required: PaymentRequired,
  expected: { payTo: string; maxPrice: string; amount?: string },
): { requirement: PaymentRequirements } | { reason: string } {
  if (required.x402Version !== 2) return { reason: 'Only x402 version 2 is supported' };
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const requirement = required.accepts.find(
    (option) =>
      option.scheme === 'exact' &&
      option.network === X402_NETWORK &&
      same(option.asset, X402_USDC),
  );
  if (!requirement) return { reason: 'No Base Sepolia USDC option offered' };
  const extra = (requirement.extra ?? {}) as Record<string, unknown>;
  if (extra.assetTransferMethod && extra.assetTransferMethod !== 'eip3009') {
    return { reason: 'Only EIP-3009 transfers are supported' };
  }
  if (extra.name !== X402_USDC_EXTRA.name || extra.version !== X402_USDC_EXTRA.version) {
    return { reason: 'Unexpected token name or version' };
  }
  if (!same(requirement.payTo, expected.payTo)) {
    return { reason: 'Service asks for a different recipient than registered' };
  }
  if (!/^[1-9]\d*$/.test(requirement.amount)) return { reason: 'Invalid price' };
  if (BigInt(requirement.amount) > BigInt(expected.maxPrice)) {
    return { reason: 'Price is above the service limit' };
  }
  if (expected.amount !== undefined && BigInt(requirement.amount) !== BigInt(expected.amount)) {
    return { reason: 'Price differs from the preflighted amount' };
  }
  if (!(requirement.maxTimeoutSeconds <= MAX_TIMEOUT_SECONDS)) {
    return { reason: 'Payment window is longer than allowed' };
  }
  return { requirement };
}

/** Unused after `validBefore` can never be used later: the token rejects it. */
export function classifyAttempt(
  state: { used: boolean; blockTime: Date },
  validBefore: Date,
): 'SETTLED' | 'FAILED' | 'UNKNOWN' {
  if (state.used) return 'SETTLED';
  return state.blockTime >= validBefore ? 'FAILED' : 'UNKNOWN';
}
```

`infrastructure/x402-signer.ts`:

```ts
import { x402Client } from '@x402/core/client';
import { encodePaymentSignatureHeader } from '@x402/core/http';
import type { PaymentRequired } from '@x402/core/types';
import { ExactEvmScheme } from '@x402/evm';
import { privateKeyToAccount } from 'viem/accounts';

export async function signX402Payment(
  privateKey: `0x${string}`,
  required: PaymentRequired,
): Promise<{ header: string; payerAddress: string; nonce: string; validBefore: Date }> {
  const account = privateKeyToAccount(privateKey);
  const client = new x402Client().register('eip155:*', new ExactEvmScheme(account));
  const payload = await client.createPaymentPayload(required);
  const authorization = (
    payload.payload as { authorization?: { nonce?: string; validBefore?: string } }
  ).authorization;
  if (!authorization?.nonce || !authorization.validBefore) {
    throw new Error('Signed payload has no EIP-3009 authorization');
  }
  return {
    header: encodePaymentSignatureHeader(payload),
    payerAddress: account.address,
    nonce: authorization.nonce,
    validBefore: new Date(Number(authorization.validBefore) * 1000),
  };
}
```

- [ ] **Step 4: Fix the existing direct path** — in `buildBoundPaymentRequired` replace `extra: {},` with:

```ts
    extra:
      input.network === X402_NETWORK &&
      input.assetAddress.toLowerCase() === X402_USDC.toLowerCase()
        ? { ...X402_USDC_EXTRA }
        : {},
```

and add to `x402-sandbox-settlement.spec.ts`:

```ts
it('adds the token name and version for test USDC', () => {
  const required = buildBoundPaymentRequired({
    paymentRequestId: 'prq',
    amountBaseUnits: '1',
    network: 'eip155:84532',
    payTo: '0x00000000000000000000000000000000000000a1',
    assetAddress: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
  });
  expect(required.accepts[0]!.extra).toEqual({ name: 'USDC', version: '2' });
});
```

- [ ] **Step 5: Run** — `npm test -- x402` → PASS.
- [ ] **Step 6: Commit** — `git commit -m "feat(payments): select and sign the approved x402 option"`

---

### Task 4: Attempt store and chain reader

**Files:**
- Create: `ports/x402-attempt.repository.ts`, `infrastructure/in-memory-x402-attempt.repository.ts`, `infrastructure/prisma-x402-attempt.repository.ts`, `infrastructure/viem-authorization-state.reader.ts` + spec, `ports/x402-service.ports.ts` (all under `src/modules/payments/`), `test/db/x402-attempt.db-spec.ts`

**Interfaces:**
- Produces:

```ts
export const X402_ATTEMPT_REPOSITORY = Symbol('X402_ATTEMPT_REPOSITORY');
export type X402Delivery = {
  httpStatus: number;
  contentType: string | null;
  responseBody: string | null;
  responseHash: string;
  deliveryError: string | null;
  settlementTx: string | null;
};
export type X402Attempt = {
  paymentRequestId: string;
  payerAddress: string | null;
  nonce: string | null;
  validBefore: Date | null;
} & { [K in keyof X402Delivery]: X402Delivery[K] | null };
export type X402AttemptRepository = {
  /** True only for the caller that created the row. Only that caller may send. */
  claim(input: { paymentRequestId: string; payerAddress: string; nonce: string; validBefore: Date }): Promise<boolean>;
  /** Creates a row without a nonce, so nothing can be sent. False if a row exists. */
  close(paymentRequestId: string): Promise<boolean>;
  find(paymentRequestId: string): Promise<X402Attempt | null>;
  saveDelivery(paymentRequestId: string, delivery: X402Delivery): Promise<void>;
};
```

and in `ports/x402-service.ports.ts`:

```ts
import type { PaymentRequired } from '@x402/core/types';
import type { GuardedResponse } from '../../../infrastructure/http/guarded-get';

export const PAID_SERVICE_CLIENT = Symbol('PAID_SERVICE_CLIENT');
export const PAYMENT_SIGNER = Symbol('PAYMENT_SIGNER');
export const AUTHORIZATION_STATE_READER = Symbol('AUTHORIZATION_STATE_READER');

export type PaidServiceClient = {
  get(url: string, headers?: Record<string, string>): Promise<GuardedResponse>;
};
export type PaymentSigner = {
  sign(required: PaymentRequired): Promise<{
    header: string;
    payerAddress: string;
    nonce: string;
    validBefore: Date;
  }>;
};
export type AuthorizationStateReader = {
  read(payer: string, nonce: string): Promise<{ used: boolean; blockTime: Date }>;
};
```

- [ ] **Step 1: Failing tests** (`viem-authorization-state.reader.spec.ts`)

```ts
import { readAuthorizationState } from './viem-authorization-state.reader';

const client = (chainId: number) => ({
  getChainId: () => Promise.resolve(chainId),
  getBlock: () => Promise.resolve({ number: 7n, timestamp: 100n }),
  readContract: jest.fn().mockResolvedValue(true),
});

it('reads state at one block', async () => {
  const c = client(84532);
  await expect(readAuthorizationState(c, '0xabc', '0xdef')).resolves.toEqual({
    used: true,
    blockTime: new Date(100_000),
  });
  expect(c.readContract).toHaveBeenCalledWith(expect.objectContaining({ blockNumber: 7n }));
});

it('refuses the wrong chain, which would look unused', async () => {
  await expect(readAuthorizationState(client(1), '0xabc', '0xdef')).rejects.toThrow('84532');
});
```

`test/db/x402-attempt.db-spec.ts` — follow the setup in `test/db/provider-repository.db-spec.ts` for the Prisma client, then:

```ts
it('lets exactly one of many concurrent callers claim or close', async () => {
  const id = `prq_${randomUUID()}`;
  const results = await Promise.all([
    repo.claim({ paymentRequestId: id, payerAddress: '0xa', nonce: '0x1', validBefore: new Date() }),
    repo.claim({ paymentRequestId: id, payerAddress: '0xa', nonce: '0x2', validBefore: new Date() }),
    repo.close(id),
  ]);
  expect(results.filter(Boolean)).toHaveLength(1);
});
```

- [ ] **Step 2: Run** — `npm test -- authorization-state` → FAIL.

- [ ] **Step 3: Implement the reader**

```ts
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createPublicClient, http, parseAbi } from 'viem';
import { X402_USDC } from '../domain/x402-service';
import type { AuthorizationStateReader } from '../ports/x402-service.ports';

const ABI = parseAbi([
  'function authorizationState(address authorizer, bytes32 nonce) view returns (bool)',
]);

type ReadClient = {
  getChainId(): Promise<number>;
  getBlock(): Promise<{ number: bigint; timestamp: bigint }>;
  readContract(args: never): Promise<unknown>;
};

export async function readAuthorizationState(
  client: ReadClient,
  payer: string,
  nonce: string,
): Promise<{ used: boolean; blockTime: Date }> {
  if ((await client.getChainId()) !== 84532) {
    throw new Error('BLOCKCHAIN_RPC_URL is not chain 84532');
  }
  const block = await client.getBlock();
  const used = await client.readContract({
    address: X402_USDC,
    abi: ABI,
    functionName: 'authorizationState',
    args: [payer, nonce],
    blockNumber: block.number,
  } as never);
  return { used: used === true, blockTime: new Date(Number(block.timestamp) * 1000) };
}

@Injectable()
export class ViemAuthorizationStateReader implements AuthorizationStateReader {
  constructor(private readonly config: ConfigService) {}

  read(payer: string, nonce: string) {
    const url = this.config.get<string>('BLOCKCHAIN_RPC_URL')?.trim();
    if (!url) return Promise.reject(new Error('BLOCKCHAIN_RPC_URL is not set'));
    const client = createPublicClient({ transport: http(url) });
    return readAuthorizationState(client as unknown as ReadClient, payer, nonce);
  }
}
```

- [ ] **Step 4: Implement the repositories**

In memory:

```ts
export class InMemoryX402AttemptRepository implements X402AttemptRepository {
  private readonly rows = new Map<string, X402Attempt>();

  private insert(paymentRequestId: string, fields: Partial<X402Attempt>): boolean {
    if (this.rows.has(paymentRequestId)) return false;
    this.rows.set(paymentRequestId, {
      payerAddress: null, nonce: null, validBefore: null, httpStatus: null,
      contentType: null, responseBody: null, responseHash: null,
      deliveryError: null, settlementTx: null, ...fields, paymentRequestId,
    });
    return true;
  }
  claim(input: Parameters<X402AttemptRepository['claim']>[0]) {
    return Promise.resolve(this.insert(input.paymentRequestId, input));
  }
  close(paymentRequestId: string) {
    return Promise.resolve(this.insert(paymentRequestId, {}));
  }
  find(paymentRequestId: string) {
    const row = this.rows.get(paymentRequestId);
    return Promise.resolve(row ? { ...row } : null);
  }
  saveDelivery(paymentRequestId: string, delivery: X402Delivery) {
    const row = this.rows.get(paymentRequestId);
    if (row) Object.assign(row, delivery);
    return Promise.resolve();
  }
}
```

Prisma:

```ts
@Injectable()
export class PrismaX402AttemptRepository implements X402AttemptRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** ON CONFLICT DO NOTHING: the count says who created the row. */
  private async insert(data: {
    paymentRequestId: string;
    payerAddress?: string;
    nonce?: string;
    validBefore?: Date;
  }): Promise<boolean> {
    const { count } = await this.prisma.x402Attempt.createMany({
      data: [data],
      skipDuplicates: true,
    });
    return count === 1;
  }
  claim(input: Parameters<X402AttemptRepository['claim']>[0]) {
    return this.insert(input);
  }
  close(paymentRequestId: string) {
    return this.insert({ paymentRequestId });
  }
  find(paymentRequestId: string): Promise<X402Attempt | null> {
    return this.prisma.x402Attempt.findUnique({ where: { paymentRequestId } });
  }
  async saveDelivery(paymentRequestId: string, delivery: X402Delivery): Promise<void> {
    await this.prisma.x402Attempt.update({ where: { paymentRequestId }, data: delivery });
  }
}
```

- [ ] **Step 5: Run** — `npm test -- authorization-state && npm run test:db` → PASS (`test:db` needs the Postgres from `docker-compose.yml`). If Docker is unavailable, say so; do not mark it passed.
- [ ] **Step 6: Commit** — `git commit -m "feat(payments): store x402 attempts and read authorization state"`

---

### Task 5: Pay-and-deliver adapter

**Files:**
- Create: `src/modules/payments/infrastructure/x402-service-payment.adapter.ts` + spec

**Interfaces:**
- Consumes: `ProvidersService.findUrlService`, `X402AttemptRepository`, `PaidServiceClient`, `PaymentSigner`, `AuthorizationStateReader`, `selectRequirement`, `classifyAttempt`
- Changes `ports/payment.port.ts`:

```ts
export type PaymentOutcomeQuery = {
  workspaceId: string;
  providerId: string;
  paymentRequestId: string;
  agentId: string;
  amountBaseUnits: string;
};
// on PaymentPort, next to findOutcome:
  /** False when this payment's path keeps no record. Absent means yes. */
  canReconcile?(query: PaymentOutcomeQuery): Promise<boolean>;
```

- Produces: `class X402ServicePaymentAdapter implements PaymentPort` with constructor `(authorizations, providers, attempts, client, signer, reader, wait = { attempts: 15, delayMs: 2000 })`

- [ ] **Step 1: Failing tests**

Build the adapter with `InMemoryPaymentAuthorizationRepository`, `InMemoryX402AttemptRepository`, and fakes:

```ts
const offer = (patch = {}) => ({
  x402Version: 2,
  resource: { url: 'https://service.example/rates' },
  accepts: [{
    scheme: 'exact', network: 'eip155:84532', asset: X402_USDC, amount: '1000',
    payTo: '0x00000000000000000000000000000000000000a1', maxTimeoutSeconds: 600,
    extra: { name: 'USDC', version: '2' }, ...patch,
  }],
});
const reply = (status: number, headers = {}, body = '') => ({
  status, headers, body: Buffer.from(body), truncated: false,
});
const asks = (patch = {}) =>
  reply(402, { 'payment-required': encodePaymentRequiredHeader(offer(patch) as never) });

let responses: Array<GuardedResponse | Error>;
let sent: Array<Record<string, string> | undefined>;
let chain: { used: boolean; blockTime: Date };
const client = {
  get: (_url: string, headers?: Record<string, string>) => {
    sent.push(headers);
    const next = responses.shift()!;
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  },
};
const signer = {
  sign: jest.fn().mockResolvedValue({
    header: 'SIG', payerAddress: '0xpayer', nonce: '0x01',
    validBefore: new Date('2030-01-01T00:00:00Z'),
  }),
};
const reader = { read: () => Promise.resolve(chain) };
const providers = {
  findUrlService: () => Promise.resolve({
    providerActive: true,
    service: {
      endpointUrl: 'https://service.example/rates', maxPriceBaseUnits: '5000',
      payTo: '0x00000000000000000000000000000000000000a1', status: 'ACTIVE',
    },
  }),
} as unknown as ProvidersService;
```

`run()` authorizes through the in-memory repository with `{ paymentRequestId: 'prq', workspaceId: 'ws', agentId: 'agt', amountBaseUnits: '1000', asset: 'USDC', network: 'eip155:84532', providerId: 'fx', policyVersion: 1, policyHash: 'h', approvalId: null, expiresAt: new Date(Date.now() + 60000) }` and calls `execute` with the same fields plus `authorizationId`, `category: null`. Use `wait = { attempts: 2, delayMs: 0 }`. Cases:

```ts
it('pays, stores the response and reports SETTLED', async () => {
  responses = [asks(), reply(200, { 'content-type': 'application/json' }, '{"usd":1}')];
  chain = { used: true, blockTime: new Date() };
  await expect(run()).resolves.toMatchObject({ outcome: 'SETTLED', settlementReference: 'x402-nonce:0x01' });
  expect(sent[1]).toEqual({ 'PAYMENT-SIGNATURE': 'SIG' });
  expect((await attempts.find('prq'))?.responseBody).toBe('{"usd":1}');
});

it.each([
  ['wrong recipient', asks({ payTo: '0x00000000000000000000000000000000000000b2' })],
  ['changed price', asks({ amount: '2000' })],
  ['mainnet only', asks({ network: 'eip155:8453' })],
  ['free response', reply(200)],
  ['unreachable', new Error('down')],
])('signs nothing on %s', async (_label, first) => {
  responses = [first];
  await expect(run()).resolves.toMatchObject({ outcome: 'FAILED' });
  expect(signer.sign).not.toHaveBeenCalled();
});

it('is UNKNOWN, never FAILED, when the call times out after sending', async () => {
  responses = [asks(), new Error('timeout')];
  chain = { used: false, blockTime: new Date() };
  await expect(run()).resolves.toMatchObject({ outcome: 'UNKNOWN' });
});

it('does not believe a success claim while the nonce is unused', async () => {
  responses = [asks(), reply(200, {}, 'ok')];
  chain = { used: false, blockTime: new Date() };
  await expect(run()).resolves.toMatchObject({ outcome: 'UNKNOWN' });
});

it('sends nothing and releases nothing when another caller holds the attempt', async () => {
  await attempts.claim({ paymentRequestId: 'prq', payerAddress: '0xp', nonce: '0x9', validBefore: new Date() });
  responses = [asks()];
  await expect(run()).resolves.toMatchObject({ outcome: 'UNKNOWN' });
  expect(sent).toHaveLength(1);
});

it('reconcile closes an unsent attempt, and settle can no longer send', async () => {
  await expect(adapter.findOutcome(query)).resolves.toMatchObject({ outcome: 'FAILED' });
  responses = [asks()];
  await expect(run()).resolves.toMatchObject({ outcome: 'UNKNOWN' });
  expect(sent).toHaveLength(1);
});

it('reconcile finishes a sent attempt from the chain', async () => {
  responses = [asks(), new Error('timeout')];
  chain = { used: false, blockTime: new Date() };
  await run();
  chain = { used: true, blockTime: new Date() };
  await expect(adapter.findOutcome(query)).resolves.toMatchObject({ outcome: 'SETTLED' });
});
```

`signer.sign` must be reset with `jest.clearAllMocks()` in `beforeEach`.

The loser after a reconcile reports `UNKNOWN`; the transaction is already `FAILED`, and `complete` never overwrites a finished row.

- [ ] **Step 2: Run** — `npm test -- x402-service-payment` → FAIL.

- [ ] **Step 3: Implement**

```ts
import { createHash } from 'node:crypto';
import { decodePaymentRequiredHeader, decodePaymentResponseHeader } from '@x402/core/http';
import type { GuardedResponse } from '../../../infrastructure/http/guarded-get';
import type { ProvidersService } from '../../providers/providers.service';
import { classifyAttempt, selectRequirement } from '../domain/x402-service';
import type { PaymentExecuteInput, PaymentExecuteResult, PaymentOutcomeQuery, PaymentPort } from '../ports/payment.port';
import type { PaymentAuthorizationPort } from '../ports/payment-authorization.port';
import type { X402AttemptRepository } from '../ports/x402-attempt.repository';
import type { AuthorizationStateReader, PaidServiceClient, PaymentSigner } from '../ports/x402-service.ports';

const failed = (failureDetail: string): PaymentExecuteResult => ({
  outcome: 'FAILED', settlementReference: null, failureDetail,
});
const unknown = (failureDetail: string, ref: string | null = null): PaymentExecuteResult => ({
  outcome: 'UNKNOWN', settlementReference: ref, failureDetail,
});

export class X402ServicePaymentAdapter implements PaymentPort {
  constructor(
    private readonly authorizations: PaymentAuthorizationPort,
    private readonly providers: ProvidersService,
    private readonly attempts: X402AttemptRepository,
    private readonly client: PaidServiceClient,
    private readonly signer: PaymentSigner,
    private readonly reader: AuthorizationStateReader,
    private readonly wait = { attempts: 15, delayMs: 2000 },
  ) {}

  async execute(input: PaymentExecuteInput): Promise<PaymentExecuteResult> {
    await this.authorizations.assertReadyForSettlement(
      input.authorizationId,
      {
        paymentRequestId: input.paymentRequestId,
        workspaceId: input.workspaceId,
        agentId: input.agentId,
        amountBaseUnits: input.amountBaseUnits,
        asset: input.asset,
        network: input.network,
        providerId: input.providerId,
      },
      input.now ?? new Date(),
    );
    const found = await this.providers.findUrlService(input.workspaceId, input.providerId);
    if (!found?.providerActive || found.service.status !== 'ACTIVE') {
      return failed('Service is not active');
    }
    const url = found.service.endpointUrl!;

    // Nothing is signed until this block succeeds, so errors here are FAILED.
    let signed: Awaited<ReturnType<PaymentSigner['sign']>>;
    try {
      const first = await this.client.get(url);
      const header = first.headers['payment-required'];
      if (first.status !== 402 || !header) {
        return failed(`Service did not ask for payment (HTTP ${first.status})`);
      }
      const required = decodePaymentRequiredHeader(header);
      const choice = selectRequirement(required, {
        payTo: found.service.payTo,
        maxPrice: found.service.maxPriceBaseUnits!,
        amount: input.amountBaseUnits,
      });
      if ('reason' in choice) return failed(choice.reason);
      signed = await this.signer.sign({ ...required, accepts: [choice.requirement] });
      const claimed = await this.attempts.claim({
        paymentRequestId: input.paymentRequestId,
        payerAddress: signed.payerAddress,
        nonce: signed.nonce,
        validBefore: signed.validBefore,
      });
      if (!claimed) return unknown('Another attempt holds this payment request');
    } catch (error) {
      return failed(`Nothing was sent: ${message(error)}`);
    }

    // The signature leaves here. From now on only the chain can say FAILED.
    const reference = `x402-nonce:${signed.nonce}`;
    let tx: string | null = null;
    let detail = 'Transfer not yet visible on chain';
    try {
      const paid = await this.client.get(url, { 'PAYMENT-SIGNATURE': signed.header });
      tx = settlementTx(paid);
      await this.attempts.saveDelivery(input.paymentRequestId, delivery(paid, tx));
    } catch (error) {
      detail = `Delivery not received: ${message(error)}`;
    }
    for (let i = 0; i < this.wait.attempts; i += 1) {
      const outcome = await this.check(signed.payerAddress, signed.nonce, signed.validBefore);
      if (outcome !== 'UNKNOWN') {
        return {
          outcome,
          settlementReference: tx ? `x402:${tx}` : reference,
          failureDetail: outcome === 'FAILED' ? 'Payment window expired unused' : null,
        };
      }
      await new Promise((resolve) => setTimeout(resolve, this.wait.delayMs));
    }
    return unknown(detail, tx ? `x402:${tx}` : reference);
  }

  async findOutcome(query: PaymentOutcomeQuery): Promise<PaymentExecuteResult> {
    let row = await this.attempts.find(query.paymentRequestId);
    if (!row) {
      // Settle may be about to send. Closing the attempt makes FAILED safe.
      if (await this.attempts.close(query.paymentRequestId)) {
        return failed('Nothing was sent');
      }
      row = await this.attempts.find(query.paymentRequestId);
    }
    if (!row?.nonce || !row.payerAddress || !row.validBefore) return failed('Nothing was sent');
    const outcome = await this.check(row.payerAddress, row.nonce, row.validBefore);
    const ref = row.settlementTx ? `x402:${row.settlementTx}` : `x402-nonce:${row.nonce}`;
    if (outcome === 'UNKNOWN') return unknown('Transfer not yet visible on chain', ref);
    return {
      outcome,
      settlementReference: ref,
      failureDetail: outcome === 'FAILED' ? 'Payment window expired unused' : null,
    };
  }

  private async check(payer: string, nonce: string, validBefore: Date) {
    try {
      return classifyAttempt(await this.reader.read(payer, nonce), validBefore);
    } catch {
      return 'UNKNOWN' as const;
    }
  }
}

function settlementTx(response: GuardedResponse): string | null {
  const header = response.headers['payment-response'];
  if (!header) return null;
  try {
    const tx = decodePaymentResponseHeader(header).transaction;
    return /^0x[0-9a-fA-F]{64}$/.test(tx) ? tx : null;
  } catch {
    return null;
  }
}

function delivery(response: GuardedResponse, tx: string | null) {
  const contentType = response.headers['content-type'] ?? null;
  const textual = !contentType || /^(text\/|application\/(json|[\w.-]+\+json))/i.test(contentType);
  const deliveryError = response.truncated
    ? 'Response is larger than 256 KB'
    : !textual
      ? 'Response is not text or JSON'
      : response.status >= 300
        ? `Service answered HTTP ${response.status}`
        : null;
  return {
    httpStatus: response.status,
    contentType,
    responseBody: response.truncated || !textual ? null : response.body.toString('utf8'),
    responseHash: createHash('sha256').update(response.body).digest('hex'),
    deliveryError,
    settlementTx: tx,
  };
}

function message(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.replace(/0x[a-fA-F0-9]{64}/g, '0x[redacted]');
}
```

`MAX_BODY_BYTES` is applied by the client in Task 6, which sets `truncated`.

- [ ] **Step 4: Run** — `npm test -- x402-service-payment` → PASS. `npm run typecheck` fails only at `payments.service.ts` `findOutcome` (missing query fields), fixed in Task 6; if so, do Step 3 of Task 6 before committing.
- [ ] **Step 5: Commit** — `git commit -m "feat(payments): pay an x402 service and deliver its response"`

---

### Task 6: Gate, router and settlement changes

**Files:**
- Create: `ports/paid-service-gate.port.ts`, `infrastructure/x402-paid-service.gate.ts` + spec, `infrastructure/routed-payment.adapter.ts` + spec, `infrastructure/x402-service.clients.ts`
- Modify: `payments.service.ts`, `payments.service.spec.ts`, `payments.module.ts`, `infrastructure/prisma-transaction.repository.ts`, `infrastructure/in-memory-transaction.repository.ts`

**Interfaces:**
- Produces: `PAID_SERVICE_GATE`, `type PaidServiceGate = { assertPayable(context: SettlementContext): Promise<void> }`
- Produces: `class RoutedPaymentAdapter implements PaymentPort` with `(isUrlService(workspaceId, providerId), urlPath: PaymentPort, fallback: PaymentPort)`
- Changes: `TransactionRepository.markSubmitted` returns null unless the row is `CREATED`

- [ ] **Step 1: Failing tests**

Gate (`x402-paid-service.gate.spec.ts`):

```ts
const env: Record<string, string> = {
  PAYMENT_MANAGER_MODE: 'inprocess',
  PAYMENT_ADAPTER: 'x402',
  PAYMENT_SIGNER_MODE: 'env',
  PAYMENT_SIGNER_PRIVATE_KEY: `0x${'1'.repeat(64)}`,
  BLOCKCHAIN_RPC_URL: 'https://rpc.example',
};
const context = { workspaceId: 'ws', providerId: 'fx', asset: 'USDC', network: 'eip155:84532' } as SettlementContext;
const gate = (patch = {}, found: unknown = { providerActive: true, service: { status: 'ACTIVE' } }) =>
  new X402PaidServiceGate(
    { get: (key: string) => ({ ...env, ...patch })[key] } as ConfigService,
    { findUrlService: () => Promise.resolve(found) } as unknown as ProvidersService,
  );

it('passes a payable URL service and ignores other providers', async () => {
  await expect(gate().assertPayable(context)).resolves.toBeUndefined();
  await expect(gate({ PAYMENT_ADAPTER: 'stub' }, null).assertPayable(context)).resolves.toBeUndefined();
});

it.each([
  [{ PAYMENT_ADAPTER: 'stub' }],
  [{ PAYMENT_MANAGER_MODE: 'rpc' }],
  [{ PAYMENT_MANAGER_MODE: 'rpc-v2' }],
  [{ BLOCKCHAIN_RPC_URL: '' }],
  [{ PAYMENT_SIGNER_PRIVATE_KEY: '' }],
])('refuses configuration %j', async (patch) => {
  await expect(gate(patch).assertPayable(context)).rejects.toMatchObject({ code: ErrorCodes.PAYMENT_SETTLEMENT_DENIED });
});

it('refuses a paused service, another asset and another network', async () => {
  await expect(gate({}, { providerActive: true, service: { status: 'PAUSED' } }).assertPayable(context)).rejects.toThrow();
  await expect(gate().assertPayable({ ...context, asset: 'EURC' })).rejects.toThrow();
  await expect(gate().assertPayable({ ...context, network: 'eip155:8453' })).rejects.toThrow();
});
```

Router (`routed-payment.adapter.spec.ts`):

```ts
const port = (name: string, reconciles = true): PaymentPort => ({
  execute: () => Promise.resolve({ outcome: 'SETTLED', settlementReference: name, failureDetail: null }),
  ...(reconciles ? { findOutcome: () => Promise.resolve({ outcome: 'SETTLED', settlementReference: name, failureDetail: null }) } : {}),
});
const router = new RoutedPaymentAdapter((_w, id) => Promise.resolve(id === 'url'), port('url'), port('other', false));
const q = (providerId: string) => ({ workspaceId: 'ws', providerId, paymentRequestId: 'p', agentId: 'a', amountBaseUnits: '1' });

it('routes by service and reconciles only paths with a record', async () => {
  expect((await router.execute(q('url') as never)).settlementReference).toBe('url');
  expect((await router.execute(q('x') as never)).settlementReference).toBe('other');
  expect(await router.canReconcile(q('url'))).toBe(true);
  expect(await router.canReconcile(q('x'))).toBe(false);
});
```

In `payments.service.spec.ts`, add (reuse its `contexts.seed` object from the ALLOW test):

```ts
it('leaves the request untouched when the paid-service gate refuses', async () => {
  // Build a PaymentsService as in beforeEach, adding two arguments after
  // serviceMetrics: undefined (webhooks), undefined (vaultRefill),
  // undefined (approvalEvidence), then the gate:
  //   { assertPayable: () => Promise.reject(new AppError(ErrorCodes.PAYMENT_SETTLEMENT_DENIED, 'no', 409)) }
  // Seed 'prq_gate', then:
  await expect(gated.settle({ workspaceId, userSubject, paymentRequestId: 'prq_gate', now }))
    .rejects.toMatchObject({ code: ErrorCodes.PAYMENT_SETTLEMENT_DENIED });
  expect(await authorizations.findByPaymentRequestId('prq_gate')).toBeNull();
  expect(await transactions.findByPaymentRequestId('prq_gate')).toBeNull();
});
```

and to the transaction repository coverage:

```ts
it('submits a transaction once', async () => {
  const repo = new InMemoryTransactionRepository();
  const row = await repo.create({
    workspaceId: 'ws', agentId: 'a', paymentRequestId: 'p', amountBaseUnits: '1', asset: 'USDC',
    network: 'eip155:84532', providerId: 'fx', createdBySubject: 'u', correlationId: null,
  });
  expect(await repo.markSubmitted(row.id, new Date())).not.toBeNull();
  expect(await repo.markSubmitted(row.id, new Date())).toBeNull();
});
```

- [ ] **Step 2: Run** — `npm test -- payments routed paid-service` → FAIL.

- [ ] **Step 3: Implement**

`ports/paid-service-gate.port.ts`:

```ts
import type { SettlementContext } from './settlement-context.port';

export const PAID_SERVICE_GATE = Symbol('PAID_SERVICE_GATE');
export type PaidServiceGate = {
  /** Throws before anything is claimed or authorized. */
  assertPayable(context: SettlementContext): Promise<void>;
};
```

Gate:

```ts
@Injectable()
export class X402PaidServiceGate implements PaidServiceGate {
  constructor(
    private readonly config: ConfigService,
    private readonly providers: ProvidersService,
  ) {}

  async assertPayable(context: SettlementContext): Promise<void> {
    const found = await this.providers.findUrlService(context.workspaceId, context.providerId);
    if (!found) return;
    const deny = (message: string) =>
      new AppError(ErrorCodes.PAYMENT_SETTLEMENT_DENIED, message, 409);
    const env = (name: string) => this.config.get<string>(name)?.trim() ?? '';
    const mode = env('PAYMENT_MANAGER_MODE').toLowerCase() || 'inprocess';
    if (
      mode !== 'inprocess' ||
      env('PAYMENT_ADAPTER').toLowerCase() !== 'x402' ||
      env('PAYMENT_SIGNER_MODE').toLowerCase() !== 'env' ||
      !/^0x[a-fA-F0-9]{64}$/.test(env('PAYMENT_SIGNER_PRIVATE_KEY')) ||
      !env('BLOCKCHAIN_RPC_URL')
    ) {
      throw deny('This server is not configured to pay URL services');
    }
    if (!found.providerActive || found.service.status !== 'ACTIVE') {
      throw deny('Service is not active');
    }
    if (context.asset !== 'USDC' || context.network !== X402_NETWORK) {
      throw deny('URL services are paid only in USDC on eip155:84532');
    }
  }
}
```

Router:

```ts
export class RoutedPaymentAdapter implements PaymentPort {
  constructor(
    private readonly isUrlService: (workspaceId: string, providerId: string) => Promise<boolean>,
    private readonly urlPath: PaymentPort,
    private readonly fallback: PaymentPort,
  ) {}

  private async pick(q: { workspaceId: string; providerId: string }) {
    return (await this.isUrlService(q.workspaceId, q.providerId)) ? this.urlPath : this.fallback;
  }
  async execute(input: PaymentExecuteInput) {
    return (await this.pick(input)).execute(input);
  }
  async canReconcile(query: PaymentOutcomeQuery) {
    return !!(await this.pick(query)).findOutcome;
  }
  async findOutcome(query: PaymentOutcomeQuery) {
    return (await this.pick(query)).findOutcome!(query);
  }
}
```

`infrastructure/x402-service.clients.ts`:

```ts
@Injectable()
export class GuardedPaidServiceClient implements PaidServiceClient {
  constructor(private readonly config: ConfigService) {}
  get(url: string, headers?: Record<string, string>) {
    return guardedGet({
      url,
      headers,
      production: this.config.get<string>('NODE_ENV') === 'production',
      maxBytes: MAX_BODY_BYTES,
    });
  }
}

@Injectable()
export class EnvPaymentSigner implements PaymentSigner {
  constructor(private readonly config: ConfigService) {}
  sign(required: PaymentRequired) {
    const key = this.config.get<string>('PAYMENT_SIGNER_PRIVATE_KEY')?.trim() ?? '';
    return signX402Payment(key as `0x${string}`, required);
  }
}
```

`payments.service.ts`: add as the last constructor parameter

```ts
    @Optional()
    @Inject(PAID_SERVICE_GATE)
    private readonly paidServiceGate?: PaidServiceGate,
```

In `settle`, immediately before the `// Pay only against a live reservation` block:

```ts
    await this.paidServiceGate?.assertPayable(context);
```

Replace the `if (!submitted) { throw ... }` block with:

```ts
    // A concurrent settle submitted it first: report theirs and pay nothing.
    if (!submitted) {
      return this.finishedElsewhere(created.id, context);
    }
```

Replace the `findOutcome` call's argument in `resolveFromRecord` with `outcomeQuery(row)`, add at the bottom of the file:

```ts
function outcomeQuery(row: TransactionRecord) {
  return {
    workspaceId: row.workspaceId,
    providerId: row.providerId,
    paymentRequestId: row.paymentRequestId,
    agentId: row.agentId,
    amountBaseUnits: row.amountBaseUnits,
  };
}
```

In `reconcile`, change the unavailable condition to:

```ts
    if (
      !this.payments.findOutcome ||
      (this.payments.canReconcile && !(await this.payments.canReconcile(outcomeQuery(row))))
    ) {
```

In `reconcileStuck`, first line inside the row's `try`:

```ts
          if (this.payments.canReconcile && !(await this.payments.canReconcile(outcomeQuery(row)))) {
            continue;
          }
```

Prisma `markSubmitted`:

```ts
    const { count } = await this.prisma.transaction.updateMany({
      where: { id, status: 'CREATED' },
      data: { status: 'SUBMITTED', submittedAt },
    });
    return count === 1 ? this.findById(id) : null;
```

In-memory `markSubmitted`: change the guard to `if (!row || row.status !== TransactionStatuses.CREATED)`.

`payments.module.ts`: add providers `PrismaX402AttemptRepository`, `GuardedPaidServiceClient`, `EnvPaymentSigner`, `ViemAuthorizationStateReader`, `X402PaidServiceGate`; bind `X402_ATTEMPT_REPOSITORY`, `PAID_SERVICE_CLIENT`, `PAYMENT_SIGNER`, `AUTHORIZATION_STATE_READER`, `PAID_SERVICE_GATE` with `useExisting`; and add:

```ts
    {
      provide: X402ServicePaymentAdapter,
      useFactory: (
        authorizations: PaymentAuthorizationPort,
        providers: ProvidersService,
        attempts: X402AttemptRepository,
        client: PaidServiceClient,
        signer: PaymentSigner,
        reader: AuthorizationStateReader,
      ) => new X402ServicePaymentAdapter(authorizations, providers, attempts, client, signer, reader),
      inject: [
        PAYMENT_AUTHORIZATION_PORT, ProvidersService, X402_ATTEMPT_REPOSITORY,
        PAID_SERVICE_CLIENT, PAYMENT_SIGNER, AUTHORIZATION_STATE_READER,
      ],
    },
```

In the `PAYMENT_PORT` factory, leave the `rpc` and `rpc-v2` returns as they are and replace the last two statements with:

```ts
        const fallback = adapter === 'x402' ? x402 : stub;
        return new RoutedPaymentAdapter(
          async (workspaceId, providerId) =>
            !!(await providers.findUrlService(workspaceId, providerId)),
          urlPath,
          fallback,
        );
```

adding `providers: ProvidersService, urlPath: X402ServicePaymentAdapter` to its parameters and `inject`.

- [ ] **Step 4: Run** — `npm test && npm run test:e2e && npm run test:db && npm run typecheck && npm run lint` → PASS. Every existing payments test must pass unchanged.
- [ ] **Step 5: Commit** — `git commit -m "feat(payments): route URL services and refuse unpayable ones before authorizing"`

---

### Task 7: Quote and delivery endpoints

**Files:**
- Create: `src/modules/payments/x402-services.service.ts` + spec, `x402-quote.controller.ts`, `dto/x402.dto.ts`
- Modify: `payments.controller.ts`, `payments.module.ts`

**Interfaces:**
- Produces: `X402ServicesService.quote({ workspaceId, userSubject, serviceId }): Promise<{ amountBaseUnits: string; asset: 'USDC'; network: string; payTo: string }>`
- Produces: `X402ServicesService.delivery({ workspaceId, userSubject, transactionId, apiKeyAgentId }): Promise<{ httpStatus: number; contentType: string | null; body: string | null; error: string | null }>`

- [ ] **Step 1: Failing tests** — construct the service with `InMemoryWorkspaceAccess` (seed `OWNER`), `InMemoryTransactionRepository`, `InMemoryX402AttemptRepository`, the `providers` and `client` fakes and the `asks()` helper from Task 5:

```ts
it('quotes the Base Sepolia price without signing', async () => {
  responses = [asks()];
  await expect(svc.quote({ workspaceId: 'ws', userSubject: 'user-1', serviceId: 's' })).resolves.toEqual({
    amountBaseUnits: '1000', asset: 'USDC', network: 'eip155:84532',
    payTo: '0x00000000000000000000000000000000000000a1',
  });
});

it('refuses a quote with the wrong recipient', async () => {
  responses = [asks({ payTo: '0x00000000000000000000000000000000000000b2' })];
  await expect(svc.quote({ workspaceId: 'ws', userSubject: 'user-1', serviceId: 's' }))
    .rejects.toMatchObject({ code: ErrorCodes.PAYMENT_SETTLEMENT_DENIED });
});

it('returns a delivery only to the workspace and the bound agent', async () => {
  const tx = await transactions.create({
    workspaceId: 'ws', agentId: 'agt', paymentRequestId: 'prq', amountBaseUnits: '1000', asset: 'USDC',
    network: 'eip155:84532', providerId: 'fx', createdBySubject: 'user-1', correlationId: null,
  });
  await attempts.claim({ paymentRequestId: 'prq', payerAddress: '0xp', nonce: '0x1', validBefore: new Date() });
  await attempts.saveDelivery('prq', {
    httpStatus: 200, contentType: 'text/plain', responseBody: 'ok', responseHash: 'h',
    deliveryError: null, settlementTx: null,
  });
  const base = { workspaceId: 'ws', userSubject: 'user-1', transactionId: tx.id };
  await expect(svc.delivery({ ...base, apiKeyAgentId: 'agt' })).resolves.toMatchObject({ body: 'ok' });
  await expect(svc.delivery({ ...base, apiKeyAgentId: 'other' }))
    .rejects.toMatchObject({ code: ErrorCodes.TRANSACTION_NOT_FOUND });
});
```

- [ ] **Step 2: Run** — `npm test -- x402-services` → FAIL.

- [ ] **Step 3: Implement**

```ts
@Injectable()
export class X402ServicesService {
  constructor(
    @Inject(WORKSPACE_ACCESS) private readonly workspaceAccess: WorkspaceAccess,
    private readonly providers: ProvidersService,
    @Inject(TRANSACTION_REPOSITORY) private readonly transactions: TransactionRepository,
    @Inject(X402_ATTEMPT_REPOSITORY) private readonly attempts: X402AttemptRepository,
    @Inject(PAID_SERVICE_CLIENT) private readonly client: PaidServiceClient,
  ) {}

  async quote(command: { workspaceId: string; userSubject: string; serviceId: string }) {
    await this.workspaceAccess.assertCan(command.userSubject, command.workspaceId, WorkspacePermissions.PREFLIGHT_RUN);
    const found = await this.providers.findUrlService(command.workspaceId, command.serviceId);
    if (!found) {
      throw new AppError(ErrorCodes.SERVICE_NOT_FOUND, 'URL service not found', 404);
    }
    const deny = (message: string) => new AppError(ErrorCodes.PAYMENT_SETTLEMENT_DENIED, message, 409);
    if (!found.providerActive || found.service.status !== 'ACTIVE') throw deny('Service is not active');
    let required;
    try {
      const response = await this.client.get(found.service.endpointUrl!);
      const header = response.headers['payment-required'];
      if (response.status !== 402 || !header) throw new Error(`HTTP ${response.status}`);
      required = decodePaymentRequiredHeader(header);
    } catch {
      throw deny('Service did not return a usable payment request');
    }
    const choice = selectRequirement(required, {
      payTo: found.service.payTo,
      maxPrice: found.service.maxPriceBaseUnits!,
    });
    if ('reason' in choice) throw deny(choice.reason);
    return {
      amountBaseUnits: choice.requirement.amount,
      asset: 'USDC' as const,
      network: X402_NETWORK,
      payTo: found.service.payTo,
    };
  }

  async delivery(command: {
    workspaceId: string;
    userSubject: string;
    transactionId: string;
    apiKeyAgentId?: string | null;
  }) {
    await this.workspaceAccess.assertCan(command.userSubject, command.workspaceId, WorkspacePermissions.PAYMENTS_READ);
    const notFound = () => new AppError(ErrorCodes.TRANSACTION_NOT_FOUND, 'Delivery not found', 404);
    const row = await this.transactions.findById(command.transactionId);
    if (
      !row ||
      row.workspaceId !== command.workspaceId ||
      !apiKeyMayActForAgent(command.apiKeyAgentId, row.agentId)
    ) {
      throw notFound();
    }
    const attempt = await this.attempts.find(row.paymentRequestId);
    if (!attempt || attempt.httpStatus === null) throw notFound();
    return {
      httpStatus: attempt.httpStatus,
      contentType: attempt.contentType,
      body: attempt.responseBody,
      error: attempt.deliveryError,
    };
  }
}
```

`dto/x402.dto.ts`:

```ts
export class X402QuoteResponseDto {
  @ApiProperty() amountBaseUnits!: string;
  @ApiProperty() asset!: string;
  @ApiProperty() network!: string;
  @ApiProperty() payTo!: string;
}
export class DeliveryResponseDto {
  @ApiProperty() httpStatus!: number;
  @ApiProperty({ nullable: true, type: String }) contentType!: string | null;
  @ApiProperty({ nullable: true, type: String, description: 'Untrusted data from the third party' })
  body!: string | null;
  @ApiProperty({ nullable: true, type: String }) error!: string | null;
}
```

`x402-quote.controller.ts`:

```ts
@ApiTags('payments')
@ApiBearerAuth()
@ApiSecurity('workspace-id')
@Controller('services')
export class X402QuoteController {
  constructor(private readonly services: X402ServicesService) {}

  @Post(':serviceId/quote')
  @HttpCode(200)
  @AllowApiKeys()
  @ApiOperation({ summary: 'Ask a URL service its current price. Signs and stores nothing.' })
  @ApiOkResponse({ type: X402QuoteResponseDto })
  quote(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('serviceId') serviceId: string,
  ): Promise<X402QuoteResponseDto> {
    return this.services.quote({
      workspaceId: workspace.workspaceId,
      userSubject: workspace.userSubject,
      serviceId,
    });
  }
}
```

In `PaymentsController` inject `X402ServicesService` and add:

```ts
  @Get('transactions/:id/delivery')
  @AllowApiKeys()
  @ApiOperation({ summary: 'The response a URL service returned for this payment' })
  @ApiOkResponse({ type: DeliveryResponseDto })
  delivery(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('id') id: string,
  ): Promise<DeliveryResponseDto> {
    return this.x402Services.delivery({
      workspaceId: workspace.workspaceId,
      userSubject: workspace.userSubject,
      transactionId: id,
      apiKeyAgentId: workspace.apiKeyAgentId ?? null,
    });
  }
```

Register `X402QuoteController` and `X402ServicesService` in the module. `test/payments.e2e-spec.ts` builds its own module with `PaymentsController`: add `{ provide: X402ServicesService, useValue: {} }` there.

The existing reconcile summary says "Needs on-chain settlement"; change it to "Needs a payment path that keeps a record."

- [ ] **Step 4: Run** — `npm test && npm run test:e2e && npm run typecheck && npm run lint` → PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(payments): quote a URL service and read its delivery"`

---

### Task 8: Docs, ADR and the real testnet run

**Files:**
- Modify: `openapi/openapi.json`, `README.md`, `.env.example`
- Create: `docs/X402_TESTNET_RUN.md`, `../aegora-docs/adr/0019-x402-url-services-backend-gated.md` (check the next free number)

- [ ] **Step 1:** `npm run openapi:export` (needs Postgres and Redis). Check the diff adds only the two fields and two paths.
- [ ] **Step 2:** In `README.md` add to the payment lifecycle section: how to register a URL service, quote → preflight → settle → delivery, the required settings (`PAYMENT_ADAPTER=x402`, `PAYMENT_SIGNER_MODE=env`, `PAYMENT_SIGNER_PRIVATE_KEY`, `BLOCKCHAIN_RPC_URL` on chain 84532, `PAYMENT_MANAGER_MODE=inprocess`), and "testnet only; only the backend limits what this wallet pays".
- [ ] **Step 3:** Write the ADR, status Proposed. Context: ADR-0010 gates the signer on the on-chain PaymentManager. Decision: for x402 URL services on testnet, the backend alone gates signing; exposure is the wallet balance. Consequences: no on-chain spending claim for this path; part 2 (vault top-up) bounds what reaches the wallet; mainnet is out of scope. Do not commit in `aegora-docs` without asking.
- [ ] **Step 4:** Run `bash scripts/verify.sh`. Expected: every check passes. Report any failure as it is.
- [ ] **Step 5: Real run — needs the user.** The user creates a new key that never held real funds, funds it from `https://faucet.circle.com` (Base Sepolia USDC) and puts it in `.env` themselves. Never ask for the key in chat, print `.env`, or commit it. No ETH is needed by this wallet: the service submits the transfer.
- [ ] **Step 6:** With the server running, register a provider (`verified: true`) and a URL service for `https://api.stablecoingateways.com/v1/fx/rates`, using the `payTo` from its current Base Sepolia option (read it from the `payment-required` header of one unpaid request, and have the user confirm it), `maxPriceBaseUnits` `5000`. Ask the user before the first real payment. Then quote → preflight → settle → delivery.
- [ ] **Step 7:** Record in `docs/X402_TESTNET_RUN.md`: date, service URL, amount, transaction hash, transaction status and receipt id. No keys or headers. If the service is offline, say so and leave this step unchecked.
- [ ] **Step 8: Commit** — `git commit -m "docs: URL services and the Base Sepolia x402 run"`

## Spec coverage

| Spec section | Task |
|---|---|
| Owner/Admin rule, data model | 2, 4 |
| Quote, delivery endpoints | 7 |
| Pre-budget checks, path table | 6 |
| Option checks, signing, existing `extra` fix | 3 |
| One sender, chain outcome, 30 s wait, reconcile race | 4, 5, 6 |
| URL safety, size cap | 1, 5 |
| ADR, testnet run, OpenAPI | 8 |
