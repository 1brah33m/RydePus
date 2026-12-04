import { apiClient } from './apiClient'

/**
 * Notification service — wired to the Django backend.
 *
 *   GET   /api/v1/notifications/            -> list()
 *   PATCH /api/v1/notifications/{id}/read/  -> markRead()
 *
 * The backend delivers notifications for trip events (accept/start/complete,
 * payments, group fills). Both students and drivers receive them.
 */

export interface ApiNotification {
  id: number
  user: number
  title: string
  message: string
  notification_type: string
  is_read: boolean
  is_sent: boolean
  sent_at: string | null
  created_at: string
  updated_at: string
}

interface Paginated<T> {
  count: number
  page: number
  page_size: number
  results: T[]
}

export class NotificationService {
  /** Current user's notifications, newest first. */
  async list(): Promise<ApiNotification[]> {
    const page = await apiClient.get<Paginated<ApiNotification> | ApiNotification[]>('/notifications/', {
      auth: true,
    })
    return Array.isArray(page) ? page : page.results
  }

  /** Mark one notification as read; returns the updated record. */
  async markRead(id: number | string): Promise<ApiNotification> {
    return apiClient.patch<ApiNotification>(`/notifications/${id}/read/`, undefined, { auth: true })
  }

  /** Number of unread notifications (for badges). */
  async unreadCount(): Promise<number> {
    const notifications = await this.list()
    return notifications.filter((n) => !n.is_read).length
  }
}

export const notificationService = new NotificationService()
