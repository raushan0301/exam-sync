import { AppThrottlerGuard, loginTracker, rateLimits, refreshTracker, trustProxySetting } from './rate-limit';

describe('rate limiting helpers', () => {
  describe('trustProxySetting (TRUST_PROXY)', () => {
    it('is off by default when the API is reached directly, and 1 hop on Vercel', () => {
      expect(trustProxySetting({})).toBe(false);
      expect(trustProxySetting({ VERCEL: '1' })).toBe(1);
    });

    it('takes a hop count, true/false, or an address list', () => {
      expect(trustProxySetting({ TRUST_PROXY: '1' })).toBe(1);
      expect(trustProxySetting({ TRUST_PROXY: '2' })).toBe(2);
      expect(trustProxySetting({ TRUST_PROXY: 'TRUE' })).toBe(true);
      expect(trustProxySetting({ TRUST_PROXY: 'false', VERCEL: '1' })).toBe(false);
      expect(trustProxySetting({ TRUST_PROXY: 'loopback, 10.0.0.0/8' })).toBe('loopback, 10.0.0.0/8');
    });
  });

  describe('trackers', () => {
    it('keys login by IP + normalised email, so case/spaces give no fresh allowance', () => {
      expect(loginTracker({ ip: '1.2.3.4', body: { email: '  A@B.Edu ' } })).toBe('ip:1.2.3.4|email:a@b.edu');
      expect(loginTracker({ ip: '1.2.3.4', body: {} })).toBe('ip:1.2.3.4|email:');
    });

    it('keys refresh by IP + a hash of the token, never the token itself', () => {
      const key = refreshTracker({ ip: '1.2.3.4', body: { refresh_token: 'secret-token-value' } });
      expect(key).toMatch(/^ip:1\.2\.3\.4\|rt:[0-9a-f]{32}$/);
      expect(key).not.toContain('secret');
      expect(refreshTracker({ ip: '1.2.3.4', body: { refresh_token: 'other' } })).not.toBe(key);
    });

    it('limits a signed-in caller by account and an anonymous one by IP', async () => {
      const guard = Object.create(AppThrottlerGuard.prototype) as { getTracker: (req: object) => Promise<string> };
      await expect(guard.getTracker({ ip: '1.2.3.4', user: { id: 'u1' } })).resolves.toBe('user:u1');
      await expect(guard.getTracker({ ip: '1.2.3.4' })).resolves.toBe('ip:1.2.3.4');
    });
  });

  describe('rateLimits (environment)', () => {
    const keys = [
      'RATE_LIMIT_PER_USER_PER_MINUTE',
      'RATE_LIMIT_ANONYMOUS_PER_IP_PER_MINUTE',
      'RATE_LIMIT_LOGIN_PER_ACCOUNT_PER_MINUTE',
      'RATE_LIMIT_REFRESH_PER_SESSION_PER_MINUTE',
      'RATE_LIMIT_AUTH_PER_IP_PER_MINUTE',
    ];
    const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
    afterEach(() => {
      for (const k of keys) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
      }
    });

    it('has campus-friendly defaults', () => {
      for (const k of keys) delete process.env[k];
      expect(rateLimits()).toEqual({
        perUserPerMinute: 300,
        anonymousPerIpPerMinute: 100,
        loginPerAccountPerMinute: 10,
        refreshPerSessionPerMinute: 10,
        authPerIpPerMinute: 1000,
      });
    });

    it('uses a valid override and ignores a broken one (keeps the default rather than 0 or NaN)', () => {
      process.env.RATE_LIMIT_PER_USER_PER_MINUTE = '600';
      process.env.RATE_LIMIT_AUTH_PER_IP_PER_MINUTE = 'lots';
      process.env.RATE_LIMIT_LOGIN_PER_ACCOUNT_PER_MINUTE = '0';
      const limits = rateLimits();
      expect(limits.perUserPerMinute).toBe(600);
      expect(limits.authPerIpPerMinute).toBe(1000);
      expect(limits.loginPerAccountPerMinute).toBe(10);
    });
  });
});
