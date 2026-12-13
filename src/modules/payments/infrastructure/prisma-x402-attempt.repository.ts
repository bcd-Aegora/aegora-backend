import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import type {
  X402Attempt,
  X402AttemptRepository,
  X402Delivery,
} from '../ports/x402-attempt.repository';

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
  async saveDelivery(
    paymentRequestId: string,
    delivery: X402Delivery,
  ): Promise<void> {
    await this.prisma.x402Attempt.update({
      where: { paymentRequestId },
      data: delivery,
    });
  }
}
