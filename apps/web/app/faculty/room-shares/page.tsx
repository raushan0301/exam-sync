'use client';

import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { RoomShareList } from '@/components/room-shares/RoomShareList';

export default function FacultyRoomSharesPage() {
  return (
    <div className="flex flex-col gap-5">
      <header className="border-b border-border pb-5">
        <Link href="/faculty/dashboard" className="inline-flex items-center gap-1 text-xs font-semibold text-primary-800 hover:underline">
          <ArrowLeft size={12} aria-hidden="true" /> Dashboard
        </Link>
        <h1 className="mt-1 text-2xl font-semibold text-text">Room Share Requests</h1>
        <p className="mt-1 text-sm text-text-muted">
          Faculty can seat two subjects in one room when their exams overlap. Agree or decline requests for your rooms.
        </p>
      </header>
      <RoomShareList />
    </div>
  );
}
