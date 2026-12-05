export type Recipient = {
  organizationId: string;
  userId: string;
};

export type Notification = {
  id: string;
  type: string;
  title: string;
  body: string;
  activityId: string | null;
  taskId: string | null;
  resourceId: string | null;
  readAt: string | null;
  createdAt: string;
};

export type NotificationPage = {
  notifications: Notification[];
  unreadCount: number;
};

export class ServiceError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly details: unknown = null) {
    super(message);
  }
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const DEFAULT_LIMIT = 20;
export const MAX_LIMIT = 50;

export function parseLimit(value: string | undefined): number {
  const limit = value === undefined ? DEFAULT_LIMIT : Number(value);
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    throw new ServiceError(400, "validation_error", `limit must be between 1 and ${MAX_LIMIT}`);
  }
  return limit;
}

export function parseNotificationId(value: string): string {
  if (!uuidPattern.test(value)) throw new ServiceError(400, "validation_error", "id must be a valid ID");
  return value;
}
