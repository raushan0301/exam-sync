/** Live checklist + strength meter for the set-new-password form (mirrors the backend's ChangePasswordDto rules). */
export function passwordChecks(password: string, current: string, temporary = false) {
  return [
    { label: 'At least 8 characters', ok: password.length >= 8 },
    { label: 'One number', ok: /\d/.test(password) },
    { label: 'One letter', ok: /[a-z]/i.test(password) },
    { label: temporary ? 'Not the same as the temporary one' : 'Not the same as the current one', ok: !!password && password !== current },
  ];
}

/** 0–3: how many of length ≥ 8, letters+digits, and (length ≥ 12 or a symbol) hold. */
export function passwordStrength(password: string): number {
  if (!password) return 0;
  let score = 0;
  if (password.length >= 8) score++;
  if (/\d/.test(password) && /[a-z]/i.test(password)) score++;
  if (password.length >= 12 || /[^a-z0-9]/i.test(password)) score++;
  return score;
}
