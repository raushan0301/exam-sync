'use client';

import { Modal } from './Modal';
import { Button } from './Button';
import { Alert } from './Alert';

export interface ConfirmationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  loading?: boolean;
  onConfirm: () => void;
  /** Why the action was refused, shown inside the dialog so it can be cancelled or retried. */
  error?: string | null;
}

/**
 * Modal preset for destructive/high-blast-radius confirmations (UX doc §6/§13):
 * names the specific consequence in `description` (caller's responsibility —
 * never a generic "Are you sure?"), requires explicit Cancel (no backdrop/Esc
 * dismiss) when `destructive`, and colors the confirm button red in that case.
 */
export function ConfirmationDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  destructive = false,
  loading = false,
  onConfirm,
  error = null,
}: ConfirmationDialogProps) {
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      preventDismiss={destructive}
      compact
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={loading}>
            {cancelLabel}
          </Button>
          <Button variant={destructive ? 'destructive' : 'primary'} onClick={onConfirm} loading={loading}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {error ? (
        <Alert color="danger" title="Couldn't do that">
          {error}
        </Alert>
      ) : null}
    </Modal>
  );
}
