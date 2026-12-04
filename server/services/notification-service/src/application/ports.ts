import type { NotificationPage, Recipient } from "../domain/notification.js";

export interface NotificationRepository {
  listForRecipient(recipient: Recipient, limit: number): Promise<NotificationPage>;
  /** Marks one of the recipient's own notifications read; resolves false when it does not exist for that recipient. */
  markRead(recipient: Recipient, id: string): Promise<boolean>;
  markAllRead(recipient: Recipient): Promise<number>;
  ping(): Promise<void>;
}

export type RequestCredentials = {
  method: string;
  sessionCookie: string | undefined;
  organizationId: string | undefined;
  origin: string | undefined;
  requestId: string;
};

/** Resolves the verified tenant scope; the identity provider stays the single authority for authorization. */
export interface TenantContextResolver {
  resolve(credentials: RequestCredentials): Promise<Recipient>;
}
