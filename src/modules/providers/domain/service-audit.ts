export const ServiceAuditActions = {
  REGISTERED: 'REGISTERED',
  UPDATED: 'UPDATED',
  PAUSED: 'PAUSED',
  RESUMED: 'RESUMED',
} as const;

export type ServiceAuditAction =
  (typeof ServiceAuditActions)[keyof typeof ServiceAuditActions];

/** `REGISTERED`: the initial values. `UPDATED`: `{from, to}` per changed field. */
export type ServiceAuditChanges = {
  name?: string | { from: string; to: string };
  category?: string | null | { from: string | null; to: string | null };
};

export type ServiceAuditEventRecord = {
  id: string;
  workspaceId: string;
  serviceId: string;
  action: ServiceAuditAction;
  actorSubject: string;
  changes: ServiceAuditChanges | null;
  createdAt: Date;
};

export type ServiceDetailsPatch = {
  name?: string;
  /** `null` clears the category; `undefined` leaves it unchanged. */
  category?: string | null;
};

/**
 * The fields of `patch` whose value really differs from `existing`, as
 * `{from, to}` pairs. `null` means nothing changed, so no event is written.
 */
export function diffServiceDetails(
  existing: { name: string; category: string | null },
  patch: ServiceDetailsPatch,
): {
  name?: { from: string; to: string };
  category?: { from: string | null; to: string | null };
} | null {
  const changes: {
    name?: { from: string; to: string };
    category?: { from: string | null; to: string | null };
  } = {};
  if (patch.name !== undefined && patch.name !== existing.name) {
    changes.name = { from: existing.name, to: patch.name };
  }
  if (patch.category !== undefined && patch.category !== existing.category) {
    changes.category = { from: existing.category, to: patch.category };
  }
  return Object.keys(changes).length > 0 ? changes : null;
}
