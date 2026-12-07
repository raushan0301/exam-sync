import { Injectable, Logger } from '@nestjs/common';
import { NotificationChannel, NotificationStatus } from '@exam-sync/db';
import { decideRetry, renderMessage } from '@exam-sync/domain-logic';
import { PrismaService } from '../prisma/prisma.service';

export interface OutgoingEmail {
  to: string;
  subject: string;
  body: string;
}

/**
 * Same placeholder as `workers/notification-worker`'s ConsoleEmailProvider (no email vendor is chosen yet), except it
 * logs only that a send happened — never the address, subject or body — because on serverless these logs are kept by the
 * host. A real provider replaces `sendEmail` below.
 */
async function sendEmail(email: OutgoingEmail, ref: { id: string; eventType: string }, logger: Logger): Promise<void> {
  void email; // a real provider sends this
  logger.log(`EMAIL (not sent — no provider configured) notification=${ref.id} event=${ref.eventType}`);
}

const DUE_STATUSES = [NotificationStatus.PENDING, NotificationStatus.RETRYING];

/**
 * Delivers due outbox rows inside the API process — the default, because no separate notification worker is deployed
 * (Vercel has no long-running process; Render runs only the API). Mirrors `processNotification` in
 * `workers/notification-worker`: IN_APP rows are delivered by existing (the row is the notification), EMAIL rows go
 * through the provider and fall into the Postgres retry/backoff/dead-letter path on failure (ADR-005).
 */
@Injectable()
export class NotificationDeliveryService {
  private readonly logger = new Logger(NotificationDeliveryService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Delivers rows that are due, oldest first, in batches until none are left or `budgetMs` runs out (a serverless
   * call has a time limit). Returns how many rows were delivered or rescheduled.
   */
  async deliverDue({ batchSize = 500, budgetMs = 40_000, now = () => new Date() } = {}): Promise<{ sent: number; failed: number }> {
    const started = Date.now();
    let sent = 0;
    let failed = 0;
    while (Date.now() - started < budgetMs) {
      const at = now();
      const due = await this.prisma.notification.findMany({
        where: { status: { in: DUE_STATUSES }, OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: at } }] },
        orderBy: { createdAt: 'asc' },
        take: batchSize,
        select: { id: true, channel: true },
      });
      if (!due.length) break;

      // In-app: the row is the delivery, so one write marks the whole batch sent.
      const inApp = due.filter((n) => n.channel === NotificationChannel.IN_APP).map((n) => n.id);
      if (inApp.length) {
        const res = await this.prisma.notification.updateMany({
          where: { id: { in: inApp }, status: { in: DUE_STATUSES } },
          data: { status: NotificationStatus.SENT, sentAt: at, lastError: null },
        });
        sent += res.count;
      }
      for (const n of due.filter((x) => x.channel !== NotificationChannel.IN_APP)) {
        if (await this.deliverOne(n.id, now)) sent += 1;
        else failed += 1;
      }
      if (due.length < batchSize) break;
    }
    return { sent, failed };
  }

  /** One non-in-app row: send, then write SENT — or the next retry / dead letter. True when sent. */
  private async deliverOne(id: string, now: () => Date): Promise<boolean> {
    const n = await this.prisma.notification.findUnique({ where: { id } });
    if (!n || !DUE_STATUSES.includes(n.status as (typeof DUE_STATUSES)[number])) return false;
    try {
      if (n.channel === NotificationChannel.EMAIL) {
        const recipient = await this.prisma.user.findUnique({ where: { id: n.recipientId }, select: { email: true } });
        if (!recipient) throw new Error(`Recipient user ${n.recipientId} not found`);
        const message = renderMessage(n.eventType, n.payload as Record<string, unknown>);
        await sendEmail({ to: recipient.email, subject: message.title, body: message.body }, n, this.logger);
      }
      await this.prisma.notification.update({ where: { id: n.id }, data: { status: NotificationStatus.SENT, sentAt: now(), lastError: null } });
      return true;
    } catch (err) {
      const attemptCount = n.attemptCount + 1;
      const decision = decideRetry(attemptCount, now());
      await this.prisma.notification.update({
        where: { id: n.id },
        data: {
          attemptCount,
          lastError: (err as Error).message,
          status: decision.outcome === 'DEAD_LETTER' ? NotificationStatus.DEAD_LETTER : NotificationStatus.RETRYING,
          nextAttemptAt: decision.outcome === 'RETRYING' ? decision.nextAttemptAt : null,
        },
      });
      if (decision.outcome === 'DEAD_LETTER') {
        // BR-044: the DEAD_LETTER row is the record; this greppable line is the alert.
        this.logger.error(JSON.stringify({ alert: 'NOTIFICATION_DEAD_LETTER', notificationId: n.id, eventType: n.eventType, channel: n.channel, attemptCount }));
      }
      return false;
    }
  }
}
