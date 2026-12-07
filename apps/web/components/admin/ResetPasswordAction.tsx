'use client';

import { useState } from 'react';
import { KeyRound } from 'lucide-react';
import { useMutation } from '@tanstack/react-query';
import { Alert, Button, ConfirmationDialog } from '@/components/ui';
import { apiFetch } from '@/lib/api-client';
import { mapError } from '@/lib/error-mapping';

/**
 * "Reset password" for an admin looking at a student or faculty member: the account goes back to its first password
 * (`firstPasswordRule` says which), must choose a new one at the next sign-in, and is signed out everywhere. No password
 * is generated or shown — the admin tells the person the same rule as for a new account.
 */
export function ResetPasswordAction({ path, name, firstPasswordRule }: { path: string; name: string; firstPasswordRule: string }) {
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(false);
  const reset = useMutation({ mutationFn: () => apiFetch<{ reset: true }>(path, { method: 'POST' }) });

  async function onConfirm() {
    try {
      await reset.mutateAsync();
      setOpen(false);
      setDone(true);
    } catch {
      // shown in the dialog via reset.error
    }
  }

  return (
    <>
      <Button
        variant="tertiary"
        leadingIcon={<KeyRound size={14} aria-hidden="true" />}
        onClick={() => {
          reset.reset();
          setDone(false);
          setOpen(true);
        }}
      >
        Reset password
      </Button>
      {done && (
        <div className="fixed bottom-4 right-4 z-50 max-w-sm" role="status">
          <Alert color="success" title="Password reset" dismissible>
            Tell {name} to sign in with the first password ({firstPasswordRule}). They&apos;ll choose a new one straight away.
          </Alert>
        </div>
      )}
      <ConfirmationDialog
        open={open}
        onOpenChange={setOpen}
        title={`Reset ${name}'s password?`}
        description={`Their password goes back to the first password (${firstPasswordRule}) and they must choose a new one when they sign in. They are signed out on every device now.`}
        confirmLabel="Reset password"
        loading={reset.isPending}
        error={reset.error ? mapError(reset.error).description : null}
        onConfirm={onConfirm}
      />
    </>
  );
}
