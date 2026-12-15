import { roomLabel } from './room-label';

describe('roomLabel', () => {
  it('joins the building and a plain number', () => {
    expect(roomLabel({ building: 'B', roomNumber: '107' })).toBe('B-107');
    expect(roomLabel({ building: 'Main Block', roomNumber: '12' })).toBe('Main Block-12');
  });

  it('does not repeat the block when the number already carries it', () => {
    expect(roomLabel({ building: 'Academic Block A', roomNumber: 'A-101' })).toBe('A-101 (Academic Block A)');
    expect(roomLabel({ building: 'A', roomNumber: 'A-101' })).toBe('A-101');
  });
});
