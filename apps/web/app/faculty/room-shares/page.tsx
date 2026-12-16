'use client';

import { RoomShareList } from '@/components/room-shares/RoomShareList';
import { PageHeader } from '@/components/ui/PageHeader';

export default function FacultyRoomSharesPage() {
  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        back={{ href: '/faculty/dashboard', label: 'Dashboard' }}
        title="Room Share Requests"
        subtitle="Faculty can seat two subjects in one room when their exams overlap. Agree or decline requests for your rooms."
      />
      <RoomShareList />
    </div>
  );
}
