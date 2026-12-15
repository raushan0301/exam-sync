import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RoomPicker } from '@/components/rooms/RoomPicker';
import type { AvailableRoomOption, ClosedRoom, SharedHold } from '@/lib/queries/types';

const drA: SharedHold = {
  quizId: 'q-a',
  quizTitle: 'DBMS Quiz',
  seats: 25,
  ownerName: 'Dr A',
  subjectCode: 'CS301',
  startTime: '10:00',
  endTime: '11:00',
  stage: 'ALLOCATED',
  needsAgreement: true,
  agreement: null,
};
const free: AvailableRoomOption = { roomId: 'free', building: 'A', floor: 1, roomNumber: '103', capacity: 30 };
const shared: AvailableRoomOption = { roomId: 'shared', building: 'A', floor: 2, roomNumber: '201', capacity: 35, sharedWith: [drA] };

function Picker({ students = 30, rooms = [free, shared], closed = [] as ClosedRoom[] }) {
  const [ids, setIds] = useState(['free']);
  const [backup, setBackup] = useState('');
  return (
    <>
      <output data-testid="ids">{ids.join(',')}</output>
      <RoomPicker
        allRooms={rooms}
        totalStudents={students}
        roomIds={ids}
        onChangeRoomIds={setIds}
        backupRoomId={backup}
        onChangeBackupRoomId={setBackup}
        savedRooms={[]}
        suggestedRoomIds={['free']}
        closedRooms={closed}
      />
    </>
  );
}

describe('sharing a room with another teacher', () => {
  it('shows who is in the room, when, and the seats left — and one click uses it instead of the room no longer needed', async () => {
    render(<Picker />);
    const section = screen.getByTestId('share-room-section');
    expect(section).toHaveTextContent('35 seats free for you');
    expect(section).toHaveTextContent(/Dr A · CS301 · DBMS Quiz · 10:00.*11:00.* · 25 seats/);
    await userEvent.click(within(section).getByRole('button', { name: /ask dr a to share/i }));
    expect(screen.getByTestId('ids')).toHaveTextContent(/^shared$/);
  });

  it('keeps the other rooms when the shared one cannot seat everyone', async () => {
    render(<Picker students={50} />);
    await userEvent.click(screen.getByRole('button', { name: /ask dr a to share/i }));
    expect(screen.getByTestId('ids')).toHaveTextContent('free,shared');
  });

  it('offers "Use this room" when nobody has to be asked', () => {
    render(<Picker rooms={[free, { ...shared, sharedWith: [{ ...drA, needsAgreement: false }] }]} />);
    expect(screen.getByRole('button', { name: /use room 201/i })).toBeInTheDocument();
  });

  it('says why a room in use cannot be shared any more', () => {
    const closed = (id: string, roomNumber: string, reason: ClosedRoom['reason']): ClosedRoom => ({ roomId: id, building: 'A', floor: 1, roomNumber, reason, sharedWith: [drA] });
    render(<Picker rooms={[free]} closed={[closed('x', '301', 'FULL'), closed('y', '302', 'TWO_EXAMS')]} />);
    const list = screen.getByTestId('closed-rooms');
    expect(list).toHaveTextContent(/301.*no seats left/);
    expect(list).toHaveTextContent(/302.*already has two exams/);
  });

  it('is not shown when no other exam uses a room at this time', () => {
    render(<Picker rooms={[free]} />);
    expect(screen.queryByTestId('share-room-section')).not.toBeInTheDocument();
  });
});
