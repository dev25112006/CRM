import type { Pool } from "pg";
import type { Notification, NotificationPage, Recipient } from "../domain/notification.js";
import type { NotificationRepository } from "../application/ports.js";

type NotificationRow = {
  id: string;
  type: string;
  title: string;
  body: string;
  activity_id: string | null;
  task_id: string | null;
  resource_id: string | null;
  read_at: Date | null;
  created_at: Date;
};

/** Reads and acknowledges rows of the `notifications` table, which this service owns for those operations. */
export class PgNotificationRepository implements NotificationRepository {
  constructor(private readonly pool: Pick<Pool, "query">) {}

  async listForRecipient(recipient: Recipient, limit: number): Promise<NotificationPage> {
    const params = [recipient.organizationId, recipient.userId];
    const [rows, unread] = await Promise.all([
      this.pool.query<NotificationRow>(
        `SELECT id, type::text AS type, title, body, activity_id, task_id, resource_id, read_at, created_at
           FROM notifications
          WHERE organization_id = $1 AND recipient_user_id = $2
          ORDER BY created_at DESC
          LIMIT $3`,
        [...params, limit],
      ),
      this.pool.query<{ unread: number }>(
        `SELECT count(*)::int AS unread
           FROM notifications
          WHERE organization_id = $1 AND recipient_user_id = $2 AND read_at IS NULL`,
        params,
      ),
    ]);
    return { notifications: rows.rows.map(toNotification), unreadCount: unread.rows[0]?.unread ?? 0 };
  }

  async markRead(recipient: Recipient, id: string): Promise<boolean> {
    const params = [id, recipient.organizationId, recipient.userId];
    const updated = await this.pool.query(
      `UPDATE notifications SET read_at = $4
        WHERE id = $1 AND organization_id = $2 AND recipient_user_id = $3 AND read_at IS NULL`,
      [...params, new Date()],
    );
    if ((updated.rowCount ?? 0) > 0) return true;
    const existing = await this.pool.query(
      "SELECT 1 FROM notifications WHERE id = $1 AND organization_id = $2 AND recipient_user_id = $3",
      params,
    );
    return (existing.rowCount ?? 0) > 0;
  }

  async markAllRead(recipient: Recipient): Promise<number> {
    const result = await this.pool.query(
      `UPDATE notifications SET read_at = $3
        WHERE organization_id = $1 AND recipient_user_id = $2 AND read_at IS NULL`,
      [recipient.organizationId, recipient.userId, new Date()],
    );
    return result.rowCount ?? 0;
  }

  async ping(): Promise<void> {
    await this.pool.query("SELECT 1");
  }
}

function toNotification(row: NotificationRow): Notification {
  return {
    id: row.id,
    type: row.type.toLowerCase(),
    title: row.title,
    body: row.body,
    activityId: row.activity_id,
    taskId: row.task_id ?? null,
    resourceId: row.resource_id,
    readAt: row.read_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
  };
}
