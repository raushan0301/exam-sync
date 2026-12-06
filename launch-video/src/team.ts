/**
 * EDIT ME: project, team and mentor details for the opening card.
 * Photos: put square images in public/team/ and set `photo` to the file name (e.g. 'raushan.jpg').
 * Leave `photo` empty to show initials instead.
 */
export const project = {
  title: 'Exam-Sync',
  subtitle: 'Intelligent Examination Management Platform',
  institution: 'Department of Computer Science & Engineering',
  year: '2026',
};

export type Person = { name: string; role: string; id?: string; photo?: string };

export const team: Person[] = [
  { name: 'Raushan Raj', role: 'Team Lead · Full-stack', id: 'Roll No. ________', photo: '' },
  { name: 'Team Member 2', role: 'Backend & Database', id: 'Roll No. ________', photo: '' },
  { name: 'Team Member 3', role: 'Frontend & UX', id: 'Roll No. ________', photo: '' },
  { name: 'Team Member 4', role: 'Testing & Docs', id: 'Roll No. ________', photo: '' },
];

export const mentor: Person = { name: 'Prof. Mentor Name', role: 'Project Mentor', id: 'Dept. of CSE', photo: '' };
