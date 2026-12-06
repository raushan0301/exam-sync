import { describe, expect, it } from 'vitest';
import { isPathAllowedForRole, dashboardPathForRole, ADMIN_NAV, FACULTY_NAV, STUDENT_NAV, isNavGroup, isNavItemActive } from '@/lib/navigation';

describe('isPathAllowedForRole (pure path-prefix -> role map)', () => {
  it('allows an admin path for ADMIN', () => {
    expect(isPathAllowedForRole('/admin/academic-structure/departments', 'ADMIN')).toBe(true);
  });

  it('rejects an admin path for STUDENT', () => {
    expect(isPathAllowedForRole('/admin/dashboard', 'STUDENT')).toBe(false);
  });

  it('allows INVIGILATOR under /faculty', () => {
    expect(isPathAllowedForRole('/faculty/dashboard', 'INVIGILATOR')).toBe(true);
  });

  it('rejects when role is null', () => {
    expect(isPathAllowedForRole('/admin/dashboard', null)).toBe(false);
  });

  it('rejects an unknown prefix', () => {
    expect(isPathAllowedForRole('/unknown/path', 'ADMIN')).toBe(false);
  });
});

describe('dashboardPathForRole', () => {
  it('maps each role to its dashboard', () => {
    expect(dashboardPathForRole('ADMIN')).toBe('/admin/dashboard');
    expect(dashboardPathForRole('FACULTY')).toBe('/faculty/dashboard');
    expect(dashboardPathForRole('INVIGILATOR')).toBe('/faculty/dashboard');
    expect(dashboardPathForRole('STUDENT')).toBe('/student/dashboard');
    expect(dashboardPathForRole(null)).toBe('/login');
  });
});

describe('nav config data shape', () => {
  it('ADMIN nav has the Academic Structure group with 4 real links', () => {
    const group = ADMIN_NAV.find((e) => isNavGroup(e) && e.label === 'Academic Structure');
    expect(group).toBeTruthy();
    if (group && isNavGroup(group)) {
      expect(group.items).toHaveLength(4);
      expect(group.items.every((i) => !!i.href)).toBe(true);
    }
  });

  it('ADMIN nav does not include Notifications in the sidebar (accessed via header bell)', () => {
    const item = ADMIN_NAV.find((e) => !isNavGroup(e) && e.label === 'Notifications');
    expect(item).toBeUndefined();
  });

  it('FACULTY nav has 8 top-level entries including Dashboard, Room Share Requests and Notifications', () => {
    expect(FACULTY_NAV.some((e) => e.label === 'Dashboard')).toBe(true);
    expect(FACULTY_NAV.some((e) => e.label === 'Notifications')).toBe(true);
    expect(FACULTY_NAV.some((e) => e.label === 'Room Share Requests')).toBe(true);
    expect(FACULTY_NAV).toHaveLength(8);
  });

  it('STUDENT nav is the four bottom-bar tabs', () => {
    expect(STUDENT_NAV).toHaveLength(4);
    expect(STUDENT_NAV.map((e) => e.label)).toEqual(['My exams', 'Past', 'Subjects', 'Notifications']);
  });

  it('no role shows a disabled (href-less) entry — every listed item is a real page', () => {
    const hrefless = (nav: typeof ADMIN_NAV) =>
      nav
        .flatMap((e) => (isNavGroup(e) ? e.items : [e]))
        .filter((e) => !e.href)
        .map((e) => e.label);
    expect(hrefless(ADMIN_NAV)).toEqual([]);
    expect(hrefless(FACULTY_NAV)).toEqual([]);
    expect(hrefless(STUDENT_NAV)).toEqual([]);
  });

  it('ADMIN nav links System Health to its page, and no longer lists Invigilation/Attendance', () => {
    const labels = ADMIN_NAV.map((e) => e.label);
    expect(labels).not.toContain('Invigilation');
    expect(labels).not.toContain('Attendance');
    const health = ADMIN_NAV.find((e) => e.label === 'System Health');
    expect(health && !isNavGroup(health) ? health.href : undefined).toBe('/admin/system-health');
  });

  it('ADMIN nav Rooms links to the real Rooms management page (Milestone 7)', () => {
    const rooms = ADMIN_NAV.find((e) => e.label === 'Rooms');
    expect(rooms && !isNavGroup(rooms) ? rooms.href : undefined).toBe('/admin/rooms');
  });

  it('ADMIN nav Faculty Assignments links to the real page (Milestone 7)', () => {
    const people = ADMIN_NAV.find((e) => e.label === 'People');
    const faItem = people && isNavGroup(people) ? people.items.find((i) => i.label === 'Faculty Assignments') : undefined;
    expect(faItem?.href).toBe('/admin/people/faculty-assignments');
  });

  it('ADMIN nav Exam Sessions links to the read-only list page (faculty-lifecycle-ownership change: admin can no longer create sessions)', () => {
    const examSessions = ADMIN_NAV.find((e) => e.label === 'Exam Sessions');
    expect(examSessions && !isNavGroup(examSessions) ? examSessions.href : undefined).toBe('/admin/exam-sessions');
  });

  it('FACULTY nav Exam Sessions links to the real "My Exam Sessions" list page (faculty-lifecycle-ownership change)', () => {
    const examSessions = FACULTY_NAV.find((e) => e.label === 'Exam Sessions');
    expect(examSessions && !isNavGroup(examSessions) ? examSessions.href : undefined).toBe('/faculty/exam-sessions');
  });

  it('ADMIN nav lists Suspension Requests right under Exam Sessions', () => {
    const labels = ADMIN_NAV.map((e) => e.label);
    expect(labels.indexOf('Suspension Requests')).toBe(labels.indexOf('Exam Sessions') + 1);
    const item = ADMIN_NAV.find((e) => e.label === 'Suspension Requests');
    expect(item && !isNavGroup(item) ? item.href : undefined).toBe('/admin/suspension-requests');
  });

  it('ADMIN nav lists Room Requests right under Suspension Requests', () => {
    const labels = ADMIN_NAV.map((e) => e.label);
    expect(labels.indexOf('Room Requests')).toBe(labels.indexOf('Suspension Requests') + 1);
    const item = ADMIN_NAV.find((e) => e.label === 'Room Requests');
    expect(item && !isNavGroup(item) ? item.href : undefined).toBe('/admin/room-requests');
  });
});

describe('isNavItemActive', () => {
  const group = ['/faculty/incidents', '/faculty/incidents/new'];
  it('highlights only the most specific item in a group', () => {
    expect(isNavItemActive('/faculty/incidents/new', '/faculty/incidents/new', group)).toBe(true);
    expect(isNavItemActive('/faculty/incidents/new', '/faculty/incidents', group)).toBe(false);
    expect(isNavItemActive('/faculty/incidents', '/faculty/incidents', group)).toBe(true);
  });
  it('still matches detail pages under an item, but not look-alike paths', () => {
    expect(isNavItemActive('/faculty/exam-sessions/abc', '/faculty/exam-sessions')).toBe(true);
    expect(isNavItemActive('/faculty/quizzes-old', '/faculty/quizzes')).toBe(false);
  });
});
