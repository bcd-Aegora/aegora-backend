import { formatAmount } from '../../modules/payments/domain/format-amount';
import { buildApprovalText } from './approval-email-content';

describe('approval email content', () => {
  it('shows USDC with 6 decimals', () => {
    expect(formatAmount('150000', 'USDC')).toBe('0.15 USDC');
    expect(formatAmount('12000000', 'USDC')).toBe('12 USDC');
    expect(formatAmount('1', 'USDC')).toBe('0.000001 USDC');
  });

  it('does not guess decimals for other assets', () => {
    expect(formatAmount('150000', 'ABC')).toBe('150000 base units of ABC');
  });

  it('lists amount, network, provider, expiry and the console link', () => {
    const text = buildApprovalText(
      {
        to: 'owner@example.com',
        agentName: 'Bot\r\nBcc: attacker@example.com',
        amountBaseUnits: '150000',
        asset: 'USDC',
        network: 'eip155:84532',
        providerId: 'prov_1',
        expiresAt: new Date('2026-12-13T13:00:00.000Z'),
      },
      'https://console.example.com/approvals',
    );

    expect(text).toContain('0.15 USDC');
    expect(text).toContain('eip155:84532');
    expect(text).toContain('prov_1');
    expect(text).toContain('2026-12-13 13:00 UTC');
    expect(text).toContain('https://console.example.com/approvals');
    expect(text).not.toContain('\nBcc:');
  });
});
