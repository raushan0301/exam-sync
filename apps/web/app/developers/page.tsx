import Image from 'next/image';
import Link from 'next/link';

interface TeamMember {
  name: string;
  role: string;
  tag: string;
  bio: string;
  linkedin: string | null;
  initials: string;
  photo?: string;
  color: string; // tailwind bg class for avatar
}

const TEAM: TeamMember[] = [
  {
    name: 'Raushan Raj',
    role: 'Lead Architect & Full-Stack Developer',
    tag: 'Lead',
    bio: 'Designed and engineered the core Exam-Sync platform — including the NestJS API, Prisma schema, Next.js dashboards, seating & conflict engines, and deployment.',
    linkedin: 'https://www.linkedin.com/in/raushan00',
    initials: 'RR',
    photo: '/team/raushan.webp',
    color: 'bg-primary-500',
  },
  {
    name: 'Priyanshu Singh',
    role: 'Data & Academic Records Coordinator',
    tag: 'Data Ops',
    bio: 'Curated and structured student, faculty, and batch datasets, ensuring clean bulk-import templates and accurate academic mappings.',
    linkedin: 'https://www.linkedin.com/in/priyanshu-singh-b42a31354',
    initials: 'PS',
    photo: '/team/priyanshu-singh.jpg',
    color: 'bg-[#5b6fa6]',
  },
  {
    name: 'Ishita Bery',
    role: 'Data Validation & QA Analyst',
    tag: 'QA & Data',
    bio: 'Verified exam session schedules, room capacities, and enrollment data against real university workflows and edge cases.',
    linkedin: 'https://www.linkedin.com/in/ishita-bery',
    initials: 'IB',
    photo: '/team/ishita-bery.jpg',
    color: 'bg-[#5a8f7b]',
  },
  {
    name: 'Paridhi Rastogi',
    role: 'Requirements & Documentation Lead',
    tag: 'Docs & Specs',
    bio: 'Compiled institutional rules, exam policies, and seating constraints into structured specifications and user guides.',
    linkedin: 'https://www.linkedin.com/in/paridhi-rastogi-4872b2295',
    initials: 'PR',
    photo: '/team/paridhi-rastogi.jpg',
    color: 'bg-[#9b6fa6]',
  },
  {
    name: 'Arshia Garg',
    role: 'Testing & Operations Support',
    tag: 'Testing',
    bio: 'Assisted with user acceptance testing, seed data preparation, and end-to-end verification across admin, faculty, and student roles.',
    linkedin: 'https://www.linkedin.com/in/arshia-garg-23b134346',
    initials: 'AG',
    photo: '/team/arshia-garg.jpg',
    color: 'bg-[#a67c5a]',
  },
];

const MENTOR: TeamMember = {
  name: 'Dr. Jaskirat Singh',
  role: 'Project Mentor',
  tag: 'Mentor',
  bio: 'Provided strategic guidance, academic workflow insights, and continuous mentorship throughout the design and development of Exam-Sync.',
  linkedin: null,
  initials: 'JS',
  photo: '/team/jaskirat-singh.jpg',
  color: 'bg-[#3d4350]',
};

export const metadata = {
  title: 'Developers — Exam-Sync',
  description: 'Meet the team behind Exam-Sync.',
};

export default function DevelopersPage() {
  return (
    <main className="min-h-screen bg-background px-4 py-16">
      {/* ── Header ── */}
      <div className="mx-auto max-w-4xl text-center mb-14">
        <Link
          href="/login"
          className="inline-flex items-center gap-1.5 text-sm text-text-muted hover:text-text mb-8 transition-colors"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M10 12L6 8l4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          Back to Exam-Sync
        </Link>

        <h1 className="text-3xl font-semibold text-text mb-3">Meet the Team</h1>
        <p className="text-sm text-text-muted max-w-md mx-auto leading-relaxed">
          Exam-Sync was built by a team of five developers as a full-stack university
          examination &amp; quiz management platform.
        </p>
      </div>

      {/* ── Project Mentor ── */}
      <div className="mx-auto max-w-4xl mb-8">
        <div className="relative flex flex-col sm:flex-row sm:items-center gap-5 rounded-xl border border-border bg-surface p-6 shadow-sm">
          {MENTOR.photo ? (
            <Image
              src={MENTOR.photo}
              alt={MENTOR.name}
              width={64}
              height={64}
              className="size-16 shrink-0 rounded-2xl object-cover object-top shadow-sm"
            />
          ) : (
            <div
              className={`${MENTOR.color} flex size-16 shrink-0 items-center justify-center rounded-2xl text-xl font-semibold text-white shadow-sm select-none`}
            >
              {MENTOR.initials}
            </div>
          )}
          <div className="flex-1">
            <span className="mb-1 inline-flex w-fit items-center rounded-md bg-neutral-100 px-2 py-0.5 text-[10px] font-medium text-neutral-600 tracking-wide uppercase">
              {MENTOR.tag}
            </span>
            <h2 className="mt-1 text-base font-semibold text-text">{MENTOR.name}</h2>
            <p className="text-xs font-medium text-primary-600 mb-2">{MENTOR.role}</p>
            <p className="text-xs text-text-muted leading-relaxed">{MENTOR.bio}</p>
          </div>
          {MENTOR.linkedin && (
            <a
              href={MENTOR.linkedin}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-primary-600 hover:text-primary-800 transition-colors shrink-0"
            >
              <LinkedInIcon />
              LinkedIn
            </a>
          )}
        </div>
      </div>

      {/* ── Cards grid ── */}
      <div className="mx-auto max-w-4xl grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {TEAM.map((member, i) => (
          <MemberCard key={i} member={member} isLead={i === 0} />
        ))}
      </div>

      {/* ── Footer ── */}
      <div className="mx-auto max-w-4xl mt-16 pt-8 border-t border-border flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-text-muted">
        <span>© {new Date().getFullYear()} Exam-Sync. Built with Next.js, NestJS &amp; Prisma.</span>
        <Link href="/login" className="hover:text-text transition-colors">
          Sign in →
        </Link>
      </div>
    </main>
  );
}

function MemberCard({ member, isLead }: { member: TeamMember; isLead: boolean }) {
  return (
    <div
      className={`relative flex flex-col rounded-xl border bg-surface p-6 shadow-sm transition-shadow hover:shadow-md ${
        isLead ? 'border-primary-300 ring-1 ring-primary-200 sm:col-span-2 lg:col-span-1' : 'border-border'
      }`}
    >
      {/* Lead badge */}
      {isLead && (
        <span className="absolute top-4 right-4 rounded-full bg-primary-100 px-2 py-0.5 text-[10px] font-semibold tracking-wide text-primary-700 uppercase">
          Lead
        </span>
      )}

      {/* Avatar */}
      {member.photo ? (
        <Image
          src={member.photo}
          alt={member.name}
          width={64}
          height={64}
          className="mb-5 size-16 rounded-2xl object-cover object-top shadow-sm"
        />
      ) : (
        <div
          className={`${member.color} mb-5 flex size-16 items-center justify-center rounded-2xl text-xl font-semibold text-white shadow-sm select-none`}
        >
          {member.initials}
        </div>
      )}

      {/* Role tag */}
      <span className="mb-1 inline-flex w-fit items-center rounded-md bg-neutral-100 px-2 py-0.5 text-[10px] font-medium text-neutral-600 tracking-wide uppercase">
        {member.tag}
      </span>

      {/* Name */}
      <h2 className="mt-1 text-base font-semibold text-text">{member.name}</h2>

      {/* Role */}
      <p className="text-xs font-medium text-primary-600 mb-3">{member.role}</p>

      {/* Bio */}
      <p className="text-xs text-text-muted leading-relaxed flex-1">{member.bio}</p>

      {/* LinkedIn link */}
      {member.linkedin ? (
        <a
          href={member.linkedin}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-5 inline-flex items-center gap-1.5 text-xs font-medium text-primary-600 hover:text-primary-800 transition-colors"
        >
          <LinkedInIcon />
          LinkedIn
        </a>
      ) : (
        <span className="mt-5 inline-flex items-center gap-1.5 text-xs text-neutral-400 cursor-default select-none">
          <LinkedInIcon className="opacity-40" />
          LinkedIn coming soon
        </span>
      )}
    </div>
  );
}

function LinkedInIcon({ className = '' }: { className?: string }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433a2.062 2.062 0 0 1-2.063-2.065 2.064 2.064 0 1 1 2.063 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z" />
    </svg>
  );
}
