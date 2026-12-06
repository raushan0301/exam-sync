'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Card } from '@/components/ui';
import { useCreateIncident, useCreateIncidentsBulk } from '@/lib/mutations/useIncidentMutations';
import { bulkErrorMessage } from '@/lib/error-mapping';
import {
  IncidentForm,
  incidentFormSchema,
  defaultIncidentFormValues,
  toIncidentApiPayload,
  type IncidentFormValues,
} from '@/components/incident/IncidentForm';
import type { SeatingAssignment } from '@/lib/queries/types';

export default function NewIncidentPage() {
  const router = useRouter();
  // ?session=&room=&seat= from the exam-day monitor, an attendance room or a seat. Read once from the URL (no
  // useSearchParams, so the page needs no Suspense boundary).
  const [initial] = useState(() => {
    if (typeof window === 'undefined') return undefined;
    const q = new URLSearchParams(window.location.search);
    return { sessionId: q.get('session') ?? undefined, roomId: q.get('room') ?? undefined, seatId: q.get('seat') ?? undefined };
  });
  const createMutation = useCreateIncident();
  const bulkMutation = useCreateIncidentsBulk();

  const form = useForm<IncidentFormValues>({
    resolver: zodResolver(incidentFormSchema),
    defaultValues: defaultIncidentFormValues(),
  });

  async function onSubmit(values: IncidentFormValues, selectedAssignments: SeatingAssignment[]) {
    try {
      if (selectedAssignments.length > 1) {
        // One request for every picked student: saved together or not at all (a retry can't duplicate anyone).
        const { exam_session_id, incident_type, severity, description, room_id } = toIncidentApiPayload(values);
        await bulkMutation.mutateAsync({
          exam_session_id,
          incident_type,
          severity,
          description,
          students: selectedAssignments.map((a) => ({ student_id: a.studentId, seat_id: a.seatId, quiz_id: a.quizId, room_id })),
        });
      } else {
        await createMutation.mutateAsync(toIncidentApiPayload(values));
      }
      router.push('/faculty/incidents');
    } catch (err) {
      form.setError('root', { message: bulkErrorMessage(err) });
    }
  }

  return (
    <div className="flex w-full max-w-6xl flex-col gap-5">
      <div className="flex items-center gap-3 border-b border-border pb-4">
        <span className="flex h-9 w-9 items-center justify-center rounded-md bg-danger-bg text-danger-text" aria-hidden="true">
          <AlertTriangle size={18} />
        </span>
        <div>
          <h1 className="text-xl font-semibold text-text">Report incident</h1>
          <p className="text-sm text-text-muted">For an exam session you are invigilating.</p>
        </div>
      </div>
      <Card>
        <IncidentForm
          form={form}
          submitLabel="Report Incident"
          submitting={createMutation.isPending || bulkMutation.isPending}
          rootError={form.formState.errors.root?.message}
          onSubmit={onSubmit}
          initial={initial}
        />
      </Card>
    </div>
  );
}
