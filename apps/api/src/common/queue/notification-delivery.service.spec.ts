import { NotificationChannel, NotificationStatus } from '@exam-sync/db';
import { NotificationDeliveryService } from './notification-delivery.service';

function buildPrisma(batches: { id: string; channel: string }[][], rows: Record<string, any> = {}) {
  const findMany = jest.fn();
  batches.forEach((b) => findMany.mockResolvedValueOnce(b));
  findMany.mockResolvedValue([]);
  return {
    notification: {
      findMany,
      updateMany: jest.fn(async ({ where }: any) => ({ count: where.id.in.length })),
      findUnique: jest.fn(async ({ where }: any) => rows[where.id] ?? null),
      update: jest.fn().mockResolvedValue({}),
    },
    user: { findUnique: jest.fn().mockResolvedValue({ email: 'student@dev.local' }) },
  } as any;
}

const NOW = new Date('2026-12-07T10:00:00.000Z');

describe('NotificationDeliveryService', () => {
  it('marks a batch of in-app rows sent with one write', async () => {
    const prisma = buildPrisma([
      [
        { id: 'n1', channel: NotificationChannel.IN_APP },
        { id: 'n2', channel: NotificationChannel.IN_APP },
      ],
    ]);
    const svc = new NotificationDeliveryService(prisma);

    const res = await svc.deliverDue({ batchSize: 10, now: () => NOW });

    expect(res).toEqual({ sent: 2, failed: 0 });
    expect(prisma.notification.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['n1', 'n2'] }, status: { in: [NotificationStatus.PENDING, NotificationStatus.RETRYING] } },
      data: { status: NotificationStatus.SENT, sentAt: NOW, lastError: null },
    });
  });

  it('keeps going batch after batch until nothing is due', async () => {
    const prisma = buildPrisma([[{ id: 'a', channel: NotificationChannel.IN_APP }, { id: 'b', channel: NotificationChannel.IN_APP }], [{ id: 'c', channel: NotificationChannel.IN_APP }]]);
    const svc = new NotificationDeliveryService(prisma);

    const res = await svc.deliverDue({ batchSize: 2, now: () => NOW });

    expect(res.sent).toBe(3);
    expect(prisma.notification.findMany).toHaveBeenCalledTimes(2); // the short second batch means none are left
  });

  it('sends an email row and marks it sent', async () => {
    const prisma = buildPrisma([[{ id: 'e1', channel: NotificationChannel.EMAIL }]], {
      e1: { id: 'e1', channel: NotificationChannel.EMAIL, status: NotificationStatus.PENDING, recipientId: 'u1', eventType: 'QUIZ_APPROVED', payload: {}, attemptCount: 0 },
    });
    const svc = new NotificationDeliveryService(prisma);

    expect(await svc.deliverDue({ now: () => NOW })).toEqual({ sent: 1, failed: 0 });
    expect(prisma.notification.update).toHaveBeenCalledWith({ where: { id: 'e1' }, data: { status: NotificationStatus.SENT, sentAt: NOW, lastError: null } });
  });

  it('schedules a retry when an email cannot be delivered', async () => {
    const prisma = buildPrisma([[{ id: 'e1', channel: NotificationChannel.EMAIL }]], {
      e1: { id: 'e1', channel: NotificationChannel.EMAIL, status: NotificationStatus.PENDING, recipientId: 'gone', eventType: 'QUIZ_APPROVED', payload: {}, attemptCount: 0 },
    });
    prisma.user.findUnique.mockResolvedValue(null);
    const svc = new NotificationDeliveryService(prisma);

    expect(await svc.deliverDue({ now: () => NOW })).toEqual({ sent: 0, failed: 1 });
    const { data } = prisma.notification.update.mock.calls[0][0];
    expect(data).toMatchObject({ attemptCount: 1, status: NotificationStatus.RETRYING, lastError: 'Recipient user gone not found' });
    expect(data.nextAttemptAt.getTime()).toBeGreaterThan(NOW.getTime());
  });
});
