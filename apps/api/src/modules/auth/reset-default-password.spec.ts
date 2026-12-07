import { ConflictException } from '@nestjs/common';
import { resetToDefaultPassword } from './reset-default-password';

const admin = { id: 'admin-1', email: 'a@dev.local', roles: ['ADMIN'], mustChangePassword: false } as any;

function deps() {
  const tx = {
    user: { update: jest.fn() },
    refreshToken: { updateMany: jest.fn() },
  };
  return {
    tx,
    prisma: { $transaction: jest.fn((cb: any) => cb(tx)) } as any,
    auditHook: { record: jest.fn() } as any,
    passwordService: { hash: jest.fn(async (p: string) => `hash(${p})`) } as any,
  };
}
const target = { userId: 'u-1', identifier: '102403981', name: 'Asha Rao', isActive: true, entityType: 'Student' as const, entityId: 's-1' };

describe('resetToDefaultPassword', () => {
  it('sets the first password, forces a change, signs out every session, and audits without the password', async () => {
    const d = deps();
    await expect(resetToDefaultPassword(d, target, admin)).resolves.toEqual({ reset: true });

    expect(d.passwordService.hash).toHaveBeenCalledWith('102403981_asharao');
    expect(d.tx.user.update).toHaveBeenCalledWith({ where: { id: 'u-1' }, data: { passwordHash: 'hash(102403981_asharao)', mustChangePassword: true } });
    expect(d.tx.refreshToken.updateMany).toHaveBeenCalledWith({ where: { userId: 'u-1', revokedAt: null }, data: { revokedAt: expect.any(Date) } });
    const audit = d.auditHook.record.mock.calls[0][0];
    expect(audit).toMatchObject({ action: 'UPDATE', entityType: 'Student', entityId: 's-1' });
    expect(JSON.stringify(audit)).not.toContain('asharao');
  });

  it('refuses a deactivated account and the admin\'s own account', async () => {
    const d = deps();
    await expect(resetToDefaultPassword(d, { ...target, isActive: false }, admin)).rejects.toThrow(ConflictException);
    await expect(resetToDefaultPassword(d, { ...target, userId: 'admin-1' }, admin)).rejects.toThrow(ConflictException);
    expect(d.tx.user.update).not.toHaveBeenCalled();
  });
});
