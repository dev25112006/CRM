import { ServiceError, parseLimit, parseNotificationId, type Recipient } from "../../domain/notification.js";
import type { NotificationRepository } from "../ports.js";

export class ListNotifications {
  constructor(private readonly repository: NotificationRepository) {}

  async execute(recipient: Recipient, limitValue: string | undefined) {
    const limit = parseLimit(limitValue);
    const { notifications, unreadCount } = await this.repository.listForRecipient(recipient, limit);
    return { data: notifications, meta: { unreadCount } };
  }
}

export class MarkNotificationRead {
  constructor(private readonly repository: NotificationRepository) {}

  async execute(recipient: Recipient, id: string) {
    const notificationId = parseNotificationId(id);
    if (!(await this.repository.markRead(recipient, notificationId))) {
      throw new ServiceError(404, "not_found", "Notification not found");
    }
    return { ok: true };
  }
}

export class MarkAllNotificationsRead {
  constructor(private readonly repository: NotificationRepository) {}

  async execute(recipient: Recipient) {
    return { ok: true, updated: await this.repository.markAllRead(recipient) };
  }
}
