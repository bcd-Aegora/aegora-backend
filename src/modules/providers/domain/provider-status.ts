export const ProviderStatuses = {
  ACTIVE: 'ACTIVE',
  PAUSED: 'PAUSED',
  REVOKED: 'REVOKED',
} as const;

export type ProviderStatus =
  (typeof ProviderStatuses)[keyof typeof ProviderStatuses];

export const ServiceStatuses = {
  ACTIVE: 'ACTIVE',
  PAUSED: 'PAUSED',
  REVOKED: 'REVOKED',
} as const;

export type ServiceStatus =
  (typeof ServiceStatuses)[keyof typeof ServiceStatuses];
