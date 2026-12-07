import { ConflictException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditHookService } from '../../common/audit/audit-hook.service';
import { AuthenticatedUser } from '../../common/auth/auth.types';
import { PasswordService } from './password.service';
import { generateDefaultPassword } from '../../common/auth/generate-default-password';

/**
 * Admin "reset password": puts an account back on its documented first password ({identifier}_{name in lowercase}, the
 * same one it was created with), forces a change at the next sign-in and signs out every session. Nothing new is
 * generated, returned or logged — the admin already knows the rule and tells the person, as for a new account.
 */
export async function resetToDefaultPassword(
  deps: { prisma: PrismaService; auditHook: AuditHookService; passwordService: PasswordService },
  target: { userId: string; identifier: string; name: string; isActive: boolean; entityType: 'Student' | 'Faculty'; entityId: string },
  actor: AuthenticatedUser,
): Promise<{ reset: true }> {
  if (!target.isActive) throw new ConflictException('This account is deactivated. Reactivate it before resetting its password.');
  if (target.userId === actor.id) throw new ConflictException('Use "Change password" to change your own password.');
  const passwordHash = await deps.passwordService.hash(generateDefaultPassword(target.identifier, target.name));
  await deps.prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: target.userId }, data: { passwordHash, mustChangePassword: true } });
    await tx.refreshToken.updateMany({ where: { userId: target.userId, revokedAt: null }, data: { revokedAt: new Date() } });
    await deps.auditHook.record(
      {
        actor,
        action: 'UPDATE',
        entityType: target.entityType,
        entityId: target.entityId,
        newValue: { mustChangePassword: true },
        reason: 'Password reset to the first password by an admin; every session signed out.',
      },
      tx,
    );
  });
  return { reset: true };
}
