import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import type {
  CreatePolicyReconciliationRecord,
  PolicyReconciliationRecord,
  PolicyReconciliationStore,
  UpdatePolicyReconciliationRecord,
} from '../ports/policy-reconciliation.store';

@Injectable()
export class PrismaPolicyReconciliationStore implements PolicyReconciliationStore {
  constructor(private readonly prisma: PrismaService) {}

  async create(
    input: CreatePolicyReconciliationRecord,
  ): Promise<PolicyReconciliationRecord> {
    return this.prisma.policyReconciliation.create({ data: input });
  }

  async update(
    id: string,
    input: UpdatePolicyReconciliationRecord,
  ): Promise<PolicyReconciliationRecord> {
    return this.prisma.policyReconciliation.update({
      where: { id },
      data: input,
    });
  }
}
