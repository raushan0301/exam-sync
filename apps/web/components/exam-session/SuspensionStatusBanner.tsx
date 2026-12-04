'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Alert, Button, ConfirmationDialog } from '@/components/ui';
import { useMyFaculty } from '@/lib/queries/useFaculty';
import { useWithdrawSuspension } from '@/lib/mutations/useSuspensionMutations';
import type { SuspensionRequest } from '@/lib/queries/types';

const when = (iso: string) => new Date(iso).toLocaleString();

export interface SuspensionStatusBannerProps {
  /** The session's most recent suspension request, if any. */
  request: SuspensionRequest | undefined;
  /** Admins get a link to the review queue; faculty just see the state. */
  isAdmin: boolean;
}

/**
 * Tells whoever is looking at a session what happened to its suspension
 * request — waiting, declined (with the admin's reason), or approved.
 */
export function SuspensionStatusBanner({ request, isAdmin }: SuspensionStatusBannerProps) {
  if (!request) return null;

  if (request.status === 'PENDING') {
    return (
      <Alert color="warning" title="Suspension requested — waiting for admin approval">
        <p>
          {request.facultyName} asked on {when(request.createdAt)} to suspend this session. Reason: {request.reason}
        </p>
        {isAdmin && (
          <p className="mt-1">
            <Link href="/admin/suspension-requests" className="font-medium underline">
              Review the request
            </Link>
          </p>
        )}
        {!isAdmin && <WithdrawSuspension request={request} />}
      </Alert>
    );
  }

  // A withdrawn request changes nothing about the session, so there is nothing to show.
  if (request.status === 'WITHDRAWN') return null;

  // Closed by the system (the exam started or was cancelled before any admin reviewed it) — no reviewer to name.
  if (request.status === 'REJECTED' && !request.reviewedByAdminId) {
    return (
      <Alert color="info" title="The suspension request was closed">
        <p>{request.reviewNote || 'It was closed without an admin review.'}</p>
      </Alert>
    );
  }

  if (request.status === 'REJECTED') {
    return (
      <Alert color="info" title="The suspension request was declined">
        <p>
          {request.reviewedAt ? `On ${when(request.reviewedAt)}, an` : 'An'} admin declined the request
          {request.reviewNote ? `: ${request.reviewNote}` : '.'} The session stays scheduled.
        </p>
      </Alert>
    );
  }

  return (
    <Alert color="success" title="This session was suspended">
      <p>
        {request.reviewedAt ? `Approved on ${when(request.reviewedAt)}. ` : ''}Its resources were released and it now
        appears under History.
        {request.reviewNote ? ` Admin note: ${request.reviewNote}` : ''}
      </p>
    </Alert>
  );
}

/** Lets the faculty member who filed a pending request take it back (co-instructors don't see it). */
function WithdrawSuspension({ request }: { request: SuspensionRequest }) {
  const { data: me } = useMyFaculty();
  const withdraw = useWithdrawSuspension();
  const [open, setOpen] = useState(false);

  if (!me || me.id !== request.requestedByFacultyId) return null;

  return (
    <div className="mt-2">
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        Withdraw request
      </Button>
      {withdraw.isError && (
        <p role="alert" className="mt-1 text-sm text-danger-text">
          {withdraw.error instanceof Error ? withdraw.error.message : 'Could not withdraw the request.'}
        </p>
      )}
      <ConfirmationDialog
        open={open}
        onOpenChange={setOpen}
        title="Withdraw the suspension request?"
        description="The admins are told you withdrew it and the session stays scheduled. You can file a new request later."
        confirmLabel="Withdraw request"
        loading={withdraw.isPending}
        onConfirm={() =>
          withdraw.mutate(request.id, {
            onSettled: () => setOpen(false),
          })
        }
      />
    </div>
  );
}
