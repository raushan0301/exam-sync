'use client';

import { useMemo, useState } from 'react';
import { AlertTriangle, CalendarPlus, Printer } from 'lucide-react';
import { Alert, cn, ErrorState } from '@/components/ui';
import { PageHeader } from '@/components/ui/PageHeader';
import { Box, FilterPill, FilterSelect, outlineBtn, solidBtn } from '@/components/admin/AdminBits';
import { EXAM_TYPES } from '@/components/quiz/exam-types';
import { examToday } from '@/lib/attachable-quizzes';
import { mapError } from '@/lib/error-mapping';
import { byDate, dayState, dayTone, entriesOn, holidayOn, leadingBlanks, monthDays, type DayState, type DayTone } from '@/lib/exam-calendar';
import { useBatches } from '@/lib/queries/useBatches';
import { useDepartments } from '@/lib/queries/useDepartments';
import { useExamCalendar } from '@/lib/queries/useExamCalendar';
import type { Batch, CalendarEntry, CalendarExam } from '@/lib/queries/types';
import { CELL, EntryLines, ExamList, Legend, MonthNav, WEEKDAYS, examCount, examTypeLabel, longDay, monthLabel, shortDay, timeLabel } from './calendar-parts';
import { CalendarEntryModal } from './CalendarEntryModal';
import { CalendarEntriesCard } from './CalendarEntriesCard';

/** How many exams a day cell names before "+N more". */
const IN_CELL = 3;

const batchLabel = (b: Batch) => `${b.year} ${b.section}${b.subsection && b.subsection !== b.section ? `/${b.subsection}` : ''}`;

/** The whole month's exams of every faculty, with filters and a print sheet; the admin also keeps the holidays here. */
export function ExamCalendarPage({ role }: { role: 'ADMIN' | 'FACULTY' }) {
  const admin = role === 'ADMIN';
  const today = examToday();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [picked, setPicked] = useState<string | null>(today);
  const [department, setDepartment] = useState('');
  const [batch, setBatch] = useState('');
  const [type, setType] = useState('');
  const [onlyMine, setOnlyMine] = useState(false);
  const [editing, setEditing] = useState<CalendarEntry | 'new' | null>(null);

  const departments = useDepartments({ all: true });
  const batches = useBatches({ all: true });
  const days = useMemo(() => monthDays(month), [month]);
  const query = useExamCalendar(days[0], days[days.length - 1]);
  const ready = query.isSuccess;
  const entries = query.data?.entries ?? [];

  const exams = useMemo(
    () =>
      (query.data?.items ?? []).filter(
        (e) =>
          (!department || e.departmentId === department) &&
          (!batch || e.batches.some((b) => b.id === batch)) &&
          (!type || e.quizType === type) &&
          (!onlyMine || e.mine),
      ),
    [query.data, department, batch, type, onlyMine],
  );
  const byDay = useMemo(() => byDate(exams), [exams]);
  const filtered = !!(department || batch || type || onlyMine);
  const filterText = [
    departments.data?.items.find((d) => d.id === department)?.name,
    batch && `Batch ${batches.data?.items.filter((b) => b.id === batch).map(batchLabel)[0] ?? ''}`,
    examTypeLabel(type || null),
    onlyMine && 'My exams',
  ]
    .filter(Boolean)
    .join(' · ');

  function changeMonth(next: string) {
    setMonth(next);
    setPicked(next === today.slice(0, 7) ? today : null);
  }

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow={admin ? 'Exam cell' : 'Faculty'}
        title={
          <>
            Exam calendar<span className="hidden print:inline">, {monthLabel(month)}</span>
          </>
        }
        subtitle={
          <>
            <span className="print:hidden">Exams of all faculty, month by month{admin ? ', with the holidays you add.' : '.'}</span>
            {filterText && <span className="hidden print:inline">{filterText}</span>}
          </>
        }
        actions={
          <div className="flex flex-wrap gap-2 print:hidden">
            <button type="button" className={outlineBtn} onClick={() => window.print()} disabled={!ready}>
              <Printer size={16} aria-hidden="true" />
              Print month
            </button>
            {admin && (
              <button type="button" className={solidBtn} onClick={() => setEditing('new')}>
                <CalendarPlus size={16} aria-hidden="true" />
                Add holiday or exam period
              </button>
            )}
          </div>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div className="flex flex-wrap items-center gap-2">
          <FilterSelect
            label="Department"
            value={department}
            onChange={setDepartment}
            className="max-w-[15rem]"
            options={[{ value: '', label: 'All departments' }, ...(departments.data?.items ?? []).map((d) => ({ value: d.id, label: d.name }))]}
          />
          <FilterSelect
            label="Batch"
            value={batch}
            onChange={setBatch}
            className="max-w-[11rem]"
            options={[
              { value: '', label: 'All batches' },
              ...(batches.data?.items ?? []).map((b) => ({ value: b.id, label: batchLabel(b) })).sort((a, b) => a.label.localeCompare(b.label)),
            ]}
          />
          <FilterSelect label="Exam type" value={type} onChange={setType} options={[{ value: '', label: 'All exam types' }, ...EXAM_TYPES]} />
          {!admin && (
            <FilterPill active={onlyMine} onClick={() => setOnlyMine(!onlyMine)}>
              My exams
            </FilterPill>
          )}
          {filtered && (
            <button
              type="button"
              className="h-9 px-2 text-sm font-medium text-primary-800 hover:underline"
              onClick={() => {
                setDepartment('');
                setBatch('');
                setType('');
                setOnlyMine(false);
              }}
            >
              Clear
            </button>
          )}
        </div>
        <MonthNav month={month} today={today} onChange={changeMonth} />
      </div>

      {query.isError ? (
        <ErrorState
          title="Couldn't load the exam calendar"
          description={mapError(query.error).description}
          onRetry={() => query.refetch()}
          retrying={query.isFetching}
        />
      ) : (
        <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_340px] print:block">
          <Box className="flex min-w-0 flex-col gap-3 p-3 sm:p-5 print:border-0 print:p-0 print:shadow-none">
            <MonthGrid month={month} days={days} today={today} ready={ready} byDay={byDay} entries={entries} picked={picked} onPick={setPicked} />
            <div className="flex flex-col gap-3 print:hidden">
              <Legend items={legendFor(days, byDay, entries, today, filtered)} />
            </div>
            <EntryLines entries={entries} />
            {ready && (
              <p className="text-xs text-text-muted" data-testid="calendar-summary">
                {monthLabel(month)}: {examCount(exams.length)} planned or waiting{filtered ? ' with these filters' : ''}
              </p>
            )}
          </Box>

          <Box className="p-5 print:hidden" testId="day-panel">
            {!picked ? (
              <p className="text-sm text-text-muted">Click a date to see its exams.</p>
            ) : (
              <DayPanel date={picked} ready={ready} exams={byDay.get(picked) ?? []} entries={entriesOn(entries, picked)} filtered={filtered} />
            )}
          </Box>
        </div>
      )}

      {ready && <PrintList exams={exams} />}

      {admin && (
        <>
          <CalendarEntriesCard today={today} onEdit={setEditing} />
          {editing && <CalendarEntryModal entry={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
        </>
      )}
    </div>
  );
}

/** A future exam sitting on a holiday needs someone to move it, so that day is red here. */
function pageState(date: string, exams: CalendarExam[], entries: CalendarEntry[], today: string): DayState {
  const state = dayState(date, exams, [], today, entries);
  return state === 'HOLIDAY' && exams.length > 0 ? 'CLASH' : state;
}

function legendFor(days: string[], byDay: Map<string, CalendarExam[]>, entries: CalendarEntry[], today: string, filtered: boolean) {
  const shown = new Set(days.map((d) => dayTone(pageState(d, byDay.get(d) ?? [], entries, today), d, entries)));
  const all: { state: DayTone; label: string }[] = [
    { state: 'FREE', label: filtered ? 'No matching exams' : 'No exams' },
    { state: 'BUSY', label: 'Exams planned' },
    { state: 'CLASH', label: 'Exam on a holiday' },
    { state: 'PERIOD', label: 'Exam period' },
    { state: 'HOLIDAY', label: 'Holiday' },
    { state: 'PAST', label: 'Past' },
  ];
  return all.filter((l) => shown.has(l.state));
}

function MonthGrid({
  month,
  days,
  today,
  ready,
  byDay,
  entries,
  picked,
  onPick,
}: {
  month: string;
  days: string[];
  today: string;
  ready: boolean;
  byDay: Map<string, CalendarExam[]>;
  entries: CalendarEntry[];
  picked: string | null;
  onPick: (date: string) => void;
}) {
  return (
    <div>
      <div className="mb-1 grid grid-cols-7 gap-1 sm:gap-1.5" aria-hidden="true">
        {WEEKDAYS.map((d) => (
          <span key={d} className="text-center text-2xs font-semibold text-text-muted">
            {d}
          </span>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1 sm:gap-1.5" aria-busy={!ready}>
        {Array.from({ length: leadingBlanks(month) }).map((_, i) => (
          <span key={`blank-${i}`} />
        ))}
        {days.map((date) => {
          const exams = byDay.get(date) ?? [];
          const state = pageState(date, exams, entries, today);
          const tone = dayTone(state, date, entries);
          const notes = entriesOn(entries, date);
          const holiday = holidayOn(entries, date);
          const note = (holiday ?? notes[0])?.title;
          const spoken = [exams.length ? examCount(exams.length) : 'no exams', holiday && 'holiday', ...notes.map((n) => n.title), state === 'PAST' && 'past']
            .filter(Boolean)
            .join(', ');
          return (
            <button
              key={date}
              type="button"
              aria-pressed={date === picked}
              aria-label={`${longDay(date)}: ${ready ? spoken : 'loading'}`}
              data-state={ready ? state : 'LOADING'}
              data-tone={ready ? tone : undefined}
              onClick={() => onPick(date)}
              className={cn(
                'flex h-14 min-w-0 flex-col items-center justify-center gap-0.5 overflow-hidden rounded-md border px-1 text-center sm:h-28 sm:items-stretch sm:justify-start sm:p-1.5 sm:text-left print:break-inside-avoid print:border-border',
                'hover:border-primary-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500',
                ready ? CELL[tone] : 'animate-pulse border-transparent bg-neutral-100 text-text-muted',
                date === picked && 'ring-2 ring-primary-800 ring-offset-1 print:ring-0 print:ring-offset-0',
              )}
            >
              <span className="flex w-full items-center justify-center gap-1 sm:justify-between">
                <span className={cn('text-sm tabular-nums', date === today ? 'font-bold underline underline-offset-2' : 'font-semibold')}>
                  {Number(date.slice(8))}
                </span>
                {state === 'CLASH' && <AlertTriangle size={12} className="shrink-0" aria-hidden="true" />}
              </span>
              {ready && (
                <>
                  {exams.length > 0 && <span className="text-2xs leading-tight sm:hidden">{exams.length}</span>}
                  <span className="hidden min-w-0 flex-col gap-0.5 text-2xs leading-tight sm:flex">
                    {note && <span className="truncate font-semibold">{note}</span>}
                    {exams.slice(0, note ? IN_CELL - 1 : IN_CELL).map((e) => (
                      <span key={e.quizId} className={cn('truncate', state !== 'CLASH' && 'text-text')}>
                        <span className="tabular-nums">{e.startTime ?? '—'}</span> {e.subjectCode}
                      </span>
                    ))}
                    {exams.length > (note ? IN_CELL - 1 : IN_CELL) && <span>+{exams.length - (note ? IN_CELL - 1 : IN_CELL)} more</span>}
                  </span>
                </>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function DayPanel({ date, ready, exams, entries, filtered }: { date: string; ready: boolean; exams: CalendarExam[]; entries: CalendarEntry[]; filtered: boolean }) {
  const holiday = entries.find((e) => e.kind === 'HOLIDAY');
  return (
    <div className="flex flex-col gap-3">
      <div>
        <h2 className="text-base font-semibold text-text">{longDay(date)}</h2>
        {ready && <p className="text-sm text-text-muted">{exams.length ? examCount(exams.length) : filtered ? 'No exams with these filters' : 'No exams'}</p>}
      </div>
      {entries.map((e) => (
        <p key={e.id} className="text-sm text-text">
          <span className={cn('font-semibold', e.kind === 'EXAM_PERIOD' && 'text-danger-text')}>{e.title}</span> · {e.kind === 'HOLIDAY' ? 'holiday, no exams' : 'exam period'}
        </p>
      ))}
      {holiday && exams.length > 0 && (
        <Alert color="danger" title="Exams planned on a holiday">
          {`${examCount(exams.length)} ${exams.length === 1 ? 'was' : 'were'} planned before this holiday was added. The faculty must choose another date.`}
        </Alert>
      )}
      {exams.length > 0 && (
        <div className="max-h-[32rem] overflow-y-auto">
          <ExamList exams={exams} narrow />
        </div>
      )}
    </div>
  );
}

/** Only on paper: every exam of the month, since a day cell has room for three. */
function PrintList({ exams }: { exams: CalendarExam[] }) {
  if (exams.length === 0) return null;
  const cell = 'border-b border-border px-2 py-1.5 text-left align-top';
  return (
    <table className="hidden w-full border-collapse text-xs print:table" data-testid="print-list">
      <thead>
        <tr>
          {['Date', 'Time', 'Subject', 'Type', 'Batch', 'Faculty', 'Status'].map((h) => (
            <th key={h} className={cn(cell, 'font-semibold')}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {exams.map((e) => (
          <tr key={e.quizId} className="break-inside-avoid">
            <td className={cn(cell, 'whitespace-nowrap')}>{shortDay(e.date)}</td>
            <td className={cn(cell, 'whitespace-nowrap tabular-nums')}>{timeLabel(e)}</td>
            <td className={cell}>
              <span className="font-mono">{e.subjectCode}</span> {e.subjectName}
            </td>
            <td className={cell}>{examTypeLabel(e.quizType) || '—'}</td>
            <td className={cell}>{e.batches.map((b) => b.label).join(', ')}</td>
            <td className={cell}>{e.facultyName}</td>
            <td className={cell}>{e.state === 'WAITING' ? 'Waiting' : 'Planned'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
