import { utcDayStart } from '../../preflight/domain/build-risk-snapshot';
import { InMemoryBudgetAdapter } from './in-memory-budget.adapter';

describe('InMemoryBudgetAdapter', () => {
  const workspaceId = 'ws_1';
  const agentId = 'agt_1';
  const now = new Date('2026-11-12T15:00:00.000Z');

  let budget: InMemoryBudgetAdapter;

  beforeEach(() => {
    budget = new InMemoryBudgetAdapter();
  });

  it('reserves until the daily limit and rejects the overflowing intent', async () => {
    const first = await budget.tryReserve({
      workspaceId,
      agentId,
      idempotencyKey: 'idem-a',
      amountBaseUnits: '700',
      dailyBudgetBaseUnits: '1000',
      now,
    });
    expect(first.ok).toBe(true);

    const second = await budget.tryReserve({
      workspaceId,
      agentId,
      idempotencyKey: 'idem-b',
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
      amountBaseUnits: '100',
      dailyBudgetBaseUnits: '1000',
      now,
    });
    const second = await budget.tryReserve({
      workspaceId,
      agentId,
      idempotencyKey: 'idem-same',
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
      amountBaseUnits: '300',
      dailyBudgetBaseUnits: '5000',
      monthlyBudgetBaseUnits: '1000',
      now,
    });
    expect(second).toEqual({ ok: false, reason: 'MONTHLY_BUDGET_EXCEEDED' });
  });
});
