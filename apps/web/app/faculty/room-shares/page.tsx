'use client';

import { RoomShareList } from '@/components/room-shares/RoomShareList';

export default function FacultyRoomSharesPage() {
  return (
    <div className="flex flex-col gap-6 p-6">
      <div>
        <h1 className="text-xl font-semibold text-text">Room Share Requests</h1>
        <p className="mt-1 text-sm text-text-muted">
          Another exam can use free seats in your room at an overlapping time only if you agree.
        </p>
      </div>
      <RoomShareList />
    </div>
  );
}
