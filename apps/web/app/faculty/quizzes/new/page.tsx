'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { HeaderChip } from '@/components/exam-session/SectionCard';
import { useCreateQuiz } from '@/lib/mutations/useQuizMutations';
import { apiFetch } from '@/lib/api-client';
import { mapError, specificForbiddenMessage } from '@/lib/error-mapping';
import { QuizForm, quizFormSchema, defaultQuizFormValues, toQuizApiPayload, type QuizFormValues } from '@/components/quiz/QuizForm';
import type { Quiz } from '@/lib/queries/types';
import { PageHeader } from '@/components/ui/PageHeader';

/**
 * New quiz. "Submit for approval" creates the quiz and submits it in one go; "Save draft" only creates it. If the
 * create works but the submit is refused, the draft is kept and the faculty lands on it to fix what is missing.
 */
export default function NewQuizPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const createMutation = useCreateQuiz();
  const [intent, setIntent] = useState<'primary' | 'secondary'>('primary');
  const [submitting, setSubmitting] = useState(false);

  const form = useForm<QuizFormValues>({
    resolver: zodResolver(quizFormSchema),
    defaultValues: defaultQuizFormValues(),
  });

  // "New quiz for this batch" (My Assignments) passes ?subject=…&batch=… to start from that pair.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const subject = params.get('subject');
    const batch = params.get('batch');
    if (subject) form.setValue('subject_id', subject);
    if (batch) form.setValue('batch_ids', [batch]);
  }, [form]);

  async function onSubmit(values: QuizFormValues, pressed: 'primary' | 'secondary') {
    setIntent(pressed);
    setSubmitting(true);
    let quiz: Quiz;
    try {
      quiz = await createMutation.mutateAsync({ ...toQuizApiPayload(values), batch_ids: values.batch_ids });
    } catch (err) {
      form.setError('root', { message: specificForbiddenMessage(err) ?? mapError(err).description });
      setSubmitting(false);
      return;
    }
    if (pressed === 'primary') {
      try {
        await apiFetch<Quiz>(`/quizzes/${quiz.id}/submit`, { method: 'POST' });
      } catch {
        // The draft exists; its page shows what still blocks submitting.
      }
      await queryClient.invalidateQueries({ queryKey: ['quizzes'] });
    }
    router.push(`/faculty/quizzes/${quiz.id}`);
  }

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        back={{ href: '/faculty/quizzes', label: 'My Quizzes' }}
        title="New quiz"
        aside={<HeaderChip>Draft</HeaderChip>}
        subtitle="Create a quiz for one of your assigned subjects and submit it for admin approval."
      />

      <QuizForm
        form={form}
        submitLabel="Submit for approval"
        secondaryLabel="Save draft"
        pendingIntent={intent}
        submitting={submitting}
        rootError={form.formState.errors.root?.message}
        onSubmit={onSubmit}
        autoFillStudentCount
      />
    </div>
  );
}
