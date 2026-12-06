'use client';

import { useEffect } from 'react';
import { useForm, FormProvider } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Alert, Button, FormField, Input, Modal } from '@/components/ui';
import { useCreateRoom, useUpdateRoom } from '@/lib/mutations/useRoomMutations';
import { mapError } from '@/lib/error-mapping';
import type { Room } from '@/lib/queries/types';

const createRoomSchema = z.object({
  building: z.string().min(1, 'Building is required.'),
  floor: z.coerce.number().int('Floor must be a whole number.'),
  room_number: z.string().min(1, 'Room number is required.'),
  capacity: z.coerce.number().int().min(1, 'Capacity must be at least 1.'),
  rows: z.coerce.number().int().min(1, 'Rows must be at least 1.'),
  columns: z.coerce.number().int().min(1, 'Columns must be at least 1.'),
});
type CreateRoomFormValues = z.infer<typeof createRoomSchema>;

const editRoomSchema = createRoomSchema.omit({ rows: true, columns: true });
type EditRoomFormValues = z.infer<typeof editRoomSchema>;

/** Add a room, or edit one's details (rows/columns are set once, at creation, because they generate the seat map). */
export function RoomFormModal({ open, editing, onClose }: { open: boolean; editing: Room | null; onClose: () => void }) {
  const createMutation = useCreateRoom();
  const updateMutation = useUpdateRoom(editing?.id ?? '');
  const createForm = useForm<CreateRoomFormValues>({
    resolver: zodResolver(createRoomSchema),
    defaultValues: { building: '', floor: 0, room_number: '', capacity: 1, rows: 1, columns: 1 },
  });
  const editForm = useForm<EditRoomFormValues>({ resolver: zodResolver(editRoomSchema) });
  const form = editing ? editForm : createForm;

  useEffect(() => {
    if (!open) return;
    if (editing) editForm.reset({ building: editing.building, floor: editing.floor, room_number: editing.roomNumber, capacity: editing.capacity });
    else createForm.reset({ building: '', floor: 0, room_number: '', capacity: 1, rows: 1, columns: 1 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing]);

  async function onSubmit(values: CreateRoomFormValues | EditRoomFormValues) {
    try {
      if (editing) await updateMutation.mutateAsync(values as EditRoomFormValues);
      else await createMutation.mutateAsync(values as CreateRoomFormValues);
      onClose();
    } catch (err) {
      form.setError('root', { message: mapError(err).description });
    }
  }

  const rootError = form.formState.errors.root?.message;
  return (
    <Modal
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={editing ? `Edit ${editing.roomNumber}` : 'Add room'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={form.handleSubmit(onSubmit as never)} loading={createMutation.isPending || updateMutation.isPending}>
            {editing ? 'Save changes' : 'Add room'}
          </Button>
        </>
      }
    >
      {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
      <FormProvider {...(form as any)}>
        <form className="grid gap-4 sm:grid-cols-2" onSubmit={form.handleSubmit(onSubmit as never)}>
          {rootError && (
            <div className="sm:col-span-2">
              <Alert color="danger">{rootError}</Alert>
            </div>
          )}
          <FormField name="building" label="Building" required>
            {(field) => <Input {...field} value={(field.value as string) ?? ''} onChange={(e) => field.onChange(e.target.value)} />}
          </FormField>
          <FormField name="room_number" label="Room number" required>
            {(field) => <Input {...field} value={(field.value as string) ?? ''} onChange={(e) => field.onChange(e.target.value)} />}
          </FormField>
          <FormField name="floor" label="Floor" description="0 is the ground floor." required>
            {(field) => <Input type="number" {...field} value={(field.value as number) ?? 0} onChange={(e) => field.onChange(e.target.valueAsNumber)} />}
          </FormField>
          <FormField name="capacity" label="Capacity" required>
            {(field) => <Input type="number" min={1} {...field} value={(field.value as number) ?? 1} onChange={(e) => field.onChange(e.target.valueAsNumber)} />}
          </FormField>
          {!editing && (
            <>
              <FormField<CreateRoomFormValues> name="rows" label="Rows" description="Sets the seat map once, when the room is added." required>
                {(field) => <Input type="number" min={1} {...field} value={(field.value as number) ?? 1} onChange={(e) => field.onChange(e.target.valueAsNumber)} />}
              </FormField>
              <FormField<CreateRoomFormValues> name="columns" label="Columns" required>
                {(field) => <Input type="number" min={1} {...field} value={(field.value as number) ?? 1} onChange={(e) => field.onChange(e.target.valueAsNumber)} />}
              </FormField>
            </>
          )}
        </form>
      </FormProvider>
    </Modal>
  );
}

