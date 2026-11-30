import { utcDayStart } from '../../preflight/domain/build-risk-snapshot';
import { InMemoryBudgetAdapter } from './in-memory-budget.adapter';

describe('InMemoryBudgetAdapter', () => {
  const workspaceId = 'ws_1';
  const agentId = 'agt_1';
  const now = new Date('2026-11-12T15:00:00.000Z');

  /** A distinct purchase with no velocity limit. */
  const purchase = (name: string) => ({
    repeat: { providerId: 'prov_1', orderId: null, requestFingerprint: name },
    activePolicyVersion: 1,
    velocityLimitPerHour: null,
  });

  let budget: InMemoryBudgetAdapter;

  beforeEach(() => {
    budget = new InMemoryBudgetAdapter();
  });

  it('reserves until the daily limit and rejects the overflowing intent', async () => {
    const first = await budget.tryReserve({
      workspaceId,
      agentId,
      idempotencyKey: 'idem-a',
      ...purchase('idem-a'),
      amountBaseUnits: '700',
      dailyBudgetBaseUnits: '1000',
      now,
    });
    expect(first.ok).toBe(true);

    const second = await budget.tryReserve({
      workspaceId,
      agentId,
      idempotencyKey: 'idem-b',
      ...purchase('idem-b'),
      amountBaseUnits: '400',
      dailyBudgetBaseUnits: '1000',
      now,
    });
    expect(second).toEqual({ ok: false, reason: 'DAILY_BUDGET_EXCEEDED' });

    expect(
      await budget.sumOpenHoldsBaseUnits(
        workspaceId,
        agentId,
        utcDayStart(now),
      ),
    ).toBe('700');
  });

  it('is idempotent on the same idempotency key', async () => {
    const first = await budget.tryReserve({
      workspaceId,
      agentId,
      idempotencyKey: 'idem-same',
      ...purchase('idem-same'),
      amountBaseUnits: '100',
      dailyBudgetBaseUnits: '1000',
      now,
    });
    const second = await budget.tryReserve({
      workspaceId,
      agentId,
      idempotencyKey: 'idem-same',
      ...purchase('idem-same'),
      amountBaseUnits: '100',
      dailyBudgetBaseUnits: '1000',
      now,
    });
    expect(first.ok && second.ok).toBe(true);
    if (first.ok && second.ok) {
      expect(second.paymentRequestId).toBe(first.paymentRequestId);
      expect(second.alreadyExisted).toBe(true);
    }
    expect(
      await budget.sumOpenHoldsBaseUnits(
        workspaceId,
        agentId,
        utcDayStart(now),
      ),
    ).toBe('100');
  });

  it('releases on reject and commits on settle', async () => {
    const reserved = await budget.tryReserve({
      workspaceId,
      agentId,
      idempotencyKey: 'idem-lifecycle',
      ...purchase('idem-lifecycle'),
      amountBaseUnits: '500',
      dailyBudgetBaseUnits: '1000',
      now,
    });
    expect(reserved.ok).toBe(true);
    if (!reserved.ok) return;

    await budget.release(reserved.paymentRequestId);
    expect(
      await budget.sumOpenHoldsBaseUnits(
        workspaceId,
        agentId,
        utcDayStart(now),
      ),
    ).toBe('0');

    const again = await budget.tryReserve({
      workspaceId,
      agentId,
      idempotencyKey: 'idem-lifecycle-2',
      ...purchase('idem-lifecycle-2'),
      amountBaseUnits: '500',
      dailyBudgetBaseUnits: '1000',
      now,
    });
    expect(again.ok).toBe(true);
    if (!again.ok) return;

    await budget.commit(again.paymentRequestId);
    expect(
      await budget.sumOpenHoldsBaseUnits(
        workspaceId,
        agentId,
        utcDayStart(now),
      ),
    ).toBe('0');
    expect(
      budget.sumCommittedBaseUnits(workspaceId, agentId, utcDayStart(now)),
    ).toBe('500');
  });

  it('serializes concurrent reserves without overspending', async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        budget.tryReserve({
          workspaceId,
          agentId,
          idempotencyKey: `idem-c-${i}`,
          ...purchase(`idem-c-${i}`),
          amountBaseUnits: '300',
          dailyBudgetBaseUnits: '1000',
          now,
        }),
      ),
    );

    const ok = results.filter((r) => r.ok);
    const denied = results.filter((r) => !r.ok);
    expect(ok.length).toBe(3);
    expect(denied.length).toBe(7);
    expect(
      await budget.sumOpenHoldsBaseUnits(
        workspaceId,
        agentId,
        utcDayStart(now),
      ),
    ).toBe('900');
  });

  it('enforces monthly budget even when the daily window still has room', async () => {
    const first = await budget.tryReserve({
      workspaceId,
      agentId,
      idempotencyKey: 'idem-m1',
      ...purchase('idem-m1'),
      amountBaseUnits: '800',
      dailyBudgetBaseUnits: '5000',
      monthlyBudgetBaseUnits: '1000',
      now,
    });
    expect(first.ok).toBe(true);

    const second = await budget.tryReserve({
      workspaceId,
      agentId,
      idempotencyKey: 'idem-m2',
      ...purchase('idem-m2'),
      amountBaseUnits: '300',
      dailyBudgetBaseUnits: '5000',
      monthlyBudgetBaseUnits: '1000',
      now,
    });
    expect(second).toEqual({ ok: false, reason: 'MONTHLY_BUDGET_EXCEEDED' });
  });

  it('refuses a second reservation for the same order', async () => {
    const reserve = (idempotencyKey: string) =>
      budget.tryReserve({
        workspaceId,
        agentId,
        idempotencyKey,
        amountBaseUnits: '100',
        dailyBudgetBaseUnits: '1000',
        activePolicyVersion: 1,
        velocityLimitPerHour: null,
        repeat: {
          providerId: 'prov_1',
          orderId: 'order-1',
          requestFingerprint: idempotencyKey,
        },
        now,
      });

    await reserve('idem-order-a');

    await expect(reserve('idem-order-b')).resolves.toEqual({
      ok: false,
      reason: 'DUPLICATE_REQUEST',
    });
  });

  it('frees an unclaimed reservation only after the ALLOW settlement window', async () => {
    const reserved = await budget.tryReserve({
      workspaceId,
      agentId,
      idempotencyKey: 'idem-old',
      ...purchase('idem-old'),
      amountBaseUnits: '100',
      dailyBudgetBaseUnits: '1000',
      now,
    });
    const id = reserved.ok ? reserved.paymentRequestId : '';
    const release = (minutes: number) =>
      budget.releaseUnspendable({
        workspaceId,
        agentId,
        activePolicyVersion: 1,
        now: new Date(now.getTime() + minutes * 60_000),
      });
    const held = () =>
      budget.sumOpenHoldsBaseUnits(workspaceId, agentId, utcDayStart(now));

    await release(14);
    await expect(held()).resolves.toBe('100');

    await budget.claimForSettlement(id, new Date(now.getTime() + 14 * 60_000));
    await release(20);
    await expect(held()).resolves.toBe('100');

    await release(30);
    await expect(held()).resolves.toBe('0');
    await expect(budget.claimForSettlement(id, now)).resolves.toBe(false);
  });

  it('counts reservations against the velocity limit', async () => {
    const reserve = (name: string) =>
      budget.tryReserve({
        workspaceId,
        agentId,
        idempotencyKey: name,
        ...purchase(name),
        velocityLimitPerHour: 1,
        amountBaseUnits: '100',
        dailyBudgetBaseUnits: '1000',
        now,
      });

    await reserve('idem-v-a');

    await expect(reserve('idem-v-b')).resolves.toEqual({
      ok: false,
      reason: 'VELOCITY_LIMIT_EXCEEDED',
    });
  });
});
