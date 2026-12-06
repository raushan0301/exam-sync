/**
 * One typed nav-tree config per role (§11), plus the path-prefix→allowed-
 * roles map shared by BOTH the layout route guards (#6) and the post-login
 * redirect logic (#8) so there is exactly one source of truth for "who can
 * go where."
 *
 * Judgment call — items with no real page yet: rendered as a disabled,
 * non-clickable label (not a dead link that 404s). This keeps the full nav
 * structure visible per FRONTEND_UX_ARCHITECTURE.md (so users can see what
 * exists in the product) without ever navigating them into a broken page.
 * See AppShell's nav renderer for the actual disabled treatment.
 */

export type PrimaryRole = 'ADMIN' | 'FACULTY' | 'STUDENT';

export interface NavLeaf {
  label: string;
  /** Present only for items with a real, already-built destination. */
  href?: string;
  /** Key into `GET /me/nav-counts` — shows that number as a red badge. */
  badgeKey?: string;
  /**
   * Set when the badge means "new since you last opened this page": opening
   * the page tells the server it was seen, which clears the badge.
   */
  seenKey?: 'assignments' | 'invigilation-duties' | 'incidents';
}

export interface NavGroup {
  label: string;
  items: NavLeaf[];
}

export type NavEntry = NavLeaf | NavGroup;

/**
 * Whether a nav item is the current page: the path is its href or below it, and no sibling item matches more
 * exactly — so on /faculty/incidents/new only "Report Incident" is active, not "My Incidents" too.
 */
export function isNavItemActive(pathname: string | null | undefined, href: string | undefined, siblingHrefs: (string | undefined)[] = []): boolean {
  const matches = (h: string) => !!pathname && (pathname === h || pathname.startsWith(`${h}/`));
  if (!href || !matches(href)) return false;
  return !siblingHrefs.some((h) => h && h !== href && h.length > href.length && matches(h));
}

export function isNavGroup(entry: NavEntry): entry is NavGroup {
  return Array.isArray((entry as NavGroup).items);
}

export const ADMIN_NAV: NavEntry[] = [
  { label: 'Dashboard', href: '/admin/dashboard' },
  {
    label: 'Academic Structure',
    items: [
      { label: 'Departments', href: '/admin/academic-structure/departments' },
      { label: 'Programs', href: '/admin/academic-structure/programs' },
      { label: 'Batches', href: '/admin/academic-structure/batches' },
      { label: 'Subjects', href: '/admin/academic-structure/subjects' },
    ],
  },
  {
    label: 'People',
    items: [
      { label: 'Students', href: '/admin/people/students' },
      { label: 'Faculty', href: '/admin/people/faculty' },
      { label: 'Enrollments', href: '/admin/people/enrollments' },
      { label: 'Faculty Assignments', href: '/admin/people/faculty-assignments' },
    ],
  },
  {
    label: 'Quizzes',
    items: [
      { label: 'All Quizzes', href: '/admin/quizzes' },
      { label: 'Approval Queue', href: '/admin/quizzes/approval-queue', badgeKey: 'quizzes.approval' },
    ],
  },
  // Faculty-lifecycle-ownership change: admin no longer creates sessions
  // (that page is gone) — this now points at the read-only "all scheduled
  // sessions" list instead of the old create form.
  { label: 'Exam Sessions', href: '/admin/exam-sessions' },
  { label: 'Suspension Requests', href: '/admin/suspension-requests', badgeKey: 'suspension-requests' },
  { label: 'Room Requests', href: '/admin/room-requests', badgeKey: 'room-requests' },
  { label: 'Rooms', href: '/admin/rooms' },
  { label: 'Incidents', href: '/admin/incidents', badgeKey: 'incidents' },
  { label: 'Reports', href: '/admin/reports' },
  { label: 'Audit Log', href: '/admin/audit-log' },
  { label: 'System Health', href: '/admin/system-health' },
];

export const FACULTY_NAV: NavEntry[] = [
  { label: 'Dashboard', href: '/faculty/dashboard' },
  { label: 'My Quizzes', href: '/faculty/quizzes', badgeKey: 'my-quizzes' },
  { label: 'My Assignments', href: '/faculty/assignments', badgeKey: 'assignments', seenKey: 'assignments' },
  { label: 'Room Share Requests', href: '/faculty/room-shares', badgeKey: 'room-shares' },
  { label: 'Exam Sessions', href: '/faculty/exam-sessions' },
  { label: 'My Invigilation Duties', href: '/faculty/invigilation-duties', badgeKey: 'invigilation-duties', seenKey: 'invigilation-duties' },
  {
    label: 'Incidents',
    items: [
      { label: 'My Incidents', href: '/faculty/incidents', badgeKey: 'incidents', seenKey: 'incidents' },
      { label: 'Report Incident', href: '/faculty/incidents/new' },
    ],
  },
  { label: 'Notifications', href: '/faculty/notifications', badgeKey: 'notifications' },
];

export const STUDENT_NAV: NavEntry[] = [
  { label: 'My exams', href: '/student/dashboard' },
  { label: 'Past', href: '/student/past' },
  { label: 'Subjects', href: '/student/subjects' },
  { label: 'Notifications', href: '/student/notifications', badgeKey: 'notifications' },
];

export const NAV_BY_ROLE: Record<PrimaryRole, NavEntry[]> = {
  ADMIN: ADMIN_NAV,
  FACULTY: FACULTY_NAV,
  STUDENT: STUDENT_NAV,
};

/**
 * Path-prefix → allowed-roles map. Reused by:
 *  - app/{admin,faculty,student}/layout.tsx RoleGate `allow` lists
 *  - login page's post-login redirect (`?redirect=` authorization check)
 * INVIGILATOR is folded into the Faculty experience per the architecture
 * doc, so it's allowed under /faculty alongside FACULTY.
 */
export const ROLE_PATH_PREFIXES: { prefix: string; roles: string[] }[] = [
  { prefix: '/admin', roles: ['ADMIN'] },
  { prefix: '/faculty', roles: ['FACULTY', 'INVIGILATOR'] },
  { prefix: '/student', roles: ['STUDENT'] },
];

export function dashboardPathForRole(role: string | null): string {
  if (role === 'ADMIN') return '/admin/dashboard';
  if (role === 'FACULTY' || role === 'INVIGILATOR') return '/faculty/dashboard';
  if (role === 'STUDENT') return '/student/dashboard';
  return '/login';
}

/** Pure function (unit-tested): is `path` an authorized destination for `role`? */
export function isPathAllowedForRole(path: string, role: string | null): boolean {
  if (!role) return false;
  // The bare prefix itself (e.g. "/faculty") has no page.tsx — only its
  // sub-routes (e.g. "/faculty/dashboard") are real, so require a "/" after
  // the prefix; otherwise a stored `?redirect=/faculty` would 404 post-login.
  const match = ROLE_PATH_PREFIXES.find((p) => path.startsWith(`${p.prefix}/`));
  if (!match) return false;
  return match.roles.includes(role);
}
