/**
 * Every authenticated request looks up its user (active? roles? must change password?). With the database far from the
 * API that lookup is a full round trip on every click, so the answer is kept in memory for a few seconds.
 *
 * Anything that changes those fields calls `forgetAuthUser` right away (deactivation, role change, password change), so
 * the short TTL only bounds what another API instance or a write racing its own transaction could still see.
 */
const TTL_MS = 20_000;
const MAX_ENTRIES = 5_000;

const entries = new Map<string, { value: unknown; expiresAt: number }>();

export function rememberedAuthUser<T>(userId: string): T | undefined {
  const hit = entries.get(userId);
  if (!hit) return undefined;
  if (hit.expiresAt <= Date.now()) {
    entries.delete(userId);
    return undefined;
  }
  return hit.value as T;
}

export function rememberAuthUser(userId: string, value: unknown): void {
  if (entries.size >= MAX_ENTRIES) {
    const oldest = entries.keys().next().value;
    if (oldest !== undefined) entries.delete(oldest);
  }
  entries.set(userId, { value, expiresAt: Date.now() + TTL_MS });
}

export function forgetAuthUser(userId: string): void {
  entries.delete(userId);
}

/** Tests only. */
export function clearAuthUserCache(): void {
  entries.clear();
}
