import { NotificationEventTypeName, RenderedMessage } from './types';

/**
 * Renders a notification's title/body from its `event_type` + `payload`
 * (ARCHITECTURE.md §AB's flow diagram: "worker pool consumes -> renders
 * template -> sends via provider").
 *
 * Disclosed scope decision (Phase 15): no DB-backed "notification
 * template" system exists anywhere in the authoritative docs —
 * PRD.md/BUSINESS_RULES.md/API_CONTRACT.md/ARCHITECTURE.md never describe
 * template CRUD, template storage, or admin-editable copy. "Renders
 * template" (§AB) is read literally as *this* — a fixed, per-event-type
 * rendering function — rather than invented as an undocumented
 * database-backed feature. Same applies to user notification
 * preferences/opt-out: no such mechanism is documented anywhere, so none
 * is implemented; every notification FR-041 requires is always sent.
 */
function q(value: string): string {
  return value ? `"${value}"` : 'the quiz';
}

/** "row 3, column 12" for a stored seat code like "C12" (same rule as the web app's lib/seat-name.ts); else "seat X". */
function seatPhrase(label: string): string {
  const match = label.trim().match(/^([A-Za-z]+)(\d+)$/);
  if (!match) return `seat ${label}`;
  let row = 0;
  for (const ch of match[1]!.toUpperCase()) row = row * 26 + (ch.charCodeAt(0) - 64);
  return `row ${row}, column ${Number(match[2])}`;
}

export function renderMessage(
  eventType: NotificationEventTypeName,
  payload: Record<string, unknown>,
): RenderedMessage {
  switch (eventType) {
    case 'QUIZ_APPROVED':
      return {
        title: 'Quiz approved',
        body: `Your quiz "${str(payload.quiz_title)}" has been approved.`,
      };
    case 'QUIZ_REJECTED':
      return {
        title: 'Quiz rejected',
        body: `Your quiz "${str(payload.quiz_title)}" was rejected. Reason: ${str(payload.reason)}`,
      };
    case 'QUIZ_SUBMITTED':
      return {
        title: 'Quiz awaiting review',
        body: `"${str(payload.quiz_title)}" was submitted and is waiting for approval.`,
      };
    case 'SEAT_ASSIGNED': {
      const session = str(payload.session_name);
      const date = str(payload.session_date);
      return {
        title: 'Seat assigned',
        body: `You have been assigned room ${str(payload.room_label)}, ${seatPhrase(str(payload.seat_label))} for ${
          session ? `"${session}"` : 'your upcoming exam'
        }${date ? ` on ${date}` : ''}.`,
      };
    }
    case 'EXAM_SESSION_RESCHEDULED':
      if (payload.as_invigilator) {
        const room = str(payload.room_label);
        return {
          title: 'Invigilation rescheduled',
          body: `"${str(payload.session_name)}", which you invigilate${room ? ` in room ${room}` : ''}, has been rescheduled to ${str(
            payload.session_date,
          )} ${str(payload.start_time)}-${str(payload.end_time)}.`,
        };
      }
      return {
        title: 'Exam rescheduled',
        body: `"${str(payload.session_name)}" has been rescheduled to ${str(payload.session_date)} ${str(
          payload.start_time,
        )}-${str(payload.end_time)}.`,
      };
    case 'EXAM_SESSION_CANCELLED':
      return {
        title: 'Exam cancelled',
        body: `"${str(payload.session_name)}" has been cancelled. Reason: ${str(payload.reason)}`,
      };
    case 'SUSPENSION_REQUESTED':
      return {
        title: 'Suspension requested',
        body: `${str(payload.faculty_name) || 'A faculty member'} asked to suspend "${str(
          payload.session_name,
        )}". Reason: ${str(payload.reason)}`,
      };
    case 'SUSPENSION_APPROVED':
      return {
        title: 'Suspension approved',
        body: `Your request to suspend "${str(payload.session_name)}" was approved. The session is cancelled and its resources are released.${
          str(payload.note) ? ` Note: ${str(payload.note)}` : ''
        }`,
      };
    case 'SUSPENSION_REJECTED':
      return {
        title: 'Suspension declined',
        body: `Your request to suspend "${str(payload.session_name)}" was declined. Reason: ${str(payload.note)}`,
      };
    case 'SUSPENSION_WITHDRAWN':
      return {
        title: 'Suspension request withdrawn',
        body: `${str(payload.faculty_name) || 'A faculty member'} withdrew the request to suspend "${str(payload.session_name)}". Nothing needs reviewing; the session stays scheduled.`,
      };
    case 'INVIGILATOR_ASSIGNED': {
      const room = str(payload.room_label);
      const date = str(payload.session_date);
      const start = str(payload.start_time);
      const end = str(payload.end_time);
      return {
        title: 'Invigilator duty assigned',
        body: `You have been assigned as ${roleLabel(payload.role)} for "${str(payload.session_name)}"${room ? ` in room ${room}` : ''}${
          date ? ` on ${date}` : ''
        }${start ? ` at ${start}${end ? `-${end}` : ''}` : ''}.`,
      };
    }
    case 'INVIGILATOR_REMOVED': {
      const room = str(payload.room_label);
      const reason = str(payload.reason);
      return payload.cause === 'SESSION_CANCELLED'
        ? {
            title: 'Invigilator duty cancelled',
            body: Array.isArray(payload.remaining_sessions) && payload.remaining_sessions.length > 0
              ? `"${str(payload.session_name)}" was cancelled. Room ${room} now has only "${(payload.remaining_sessions as unknown[]).map(String).join('", "')}" — you still invigilate it.${reason ? ` Reason: ${reason}` : ''}`
              : `"${str(payload.session_name)}" was cancelled, so your invigilator duty${room ? ` in room ${room}` : ''} is cancelled.${
              reason ? ` Reason: ${reason}` : ''
            }`,
          }
        : {
            title: 'Invigilator duty removed',
            body: `You are no longer assigned to invigilate "${str(payload.session_name)}"${room ? ` in room ${room}` : ''}.`,
          };
    }
    case 'ROOM_SHARE_REQUESTED': {
      const room = str(payload.room_label);
      return {
        title: 'Request to share a room',
        body: `${str(payload.requester_name) || 'Another faculty member'} asks to share ${room ? `room ${room}` : 'a room'} with ${q(str(payload.owner_quiz_title))}: ${q(str(payload.requester_quiz_title))} needs ${str(payload.seats)} seats on ${str(payload.share_date)}, ${str(payload.start_time)}–${str(payload.end_time)}. Accept or decline under Room Share Requests.`,
      };
    }
    case 'ROOM_SHARE_ACCEPTED': {
      const room = str(payload.room_label);
      return {
        title: 'Room share agreed',
        body: `${str(payload.owner_name) || 'The other faculty member'} agreed to share ${room ? `room ${room}` : 'the room'} with ${q(str(payload.requester_quiz_title))}. It now goes to the admin for approval as usual.`,
      };
    }
    case 'ROOM_SHARE_DECLINED': {
      const room = str(payload.room_label);
      const reason = str(payload.reason);
      return {
        title: 'Room share declined',
        body: `${str(payload.owner_name) || 'The other faculty member'} declined to share ${room ? `room ${room}` : 'the room'} with ${q(str(payload.requester_quiz_title))}.${reason ? ` Reason: ${reason}` : ''} Choose another room and submit the quiz again.`,
      };
    }
    case 'STUDENT_DETAINED': {
      const note = str(payload.note);
      return {
        title: 'Not permitted to sit the exam',
        body: `You have been detained from ${q(str(payload.quiz_title))} (${str(payload.session_name)}, ${str(payload.session_date)}). Reason: ${str(payload.reason_label)}${note ? ` — ${note}` : ''}. Contact your faculty if you think this is a mistake.`,
      };
    }
    case 'STUDENT_DETAIN_LIFTED': {
      return {
        title: 'Permitted to sit the exam',
        body: `You are now allowed to sit ${q(str(payload.quiz_title))} (${str(payload.session_name)}, ${str(payload.session_date)}). Your seat will be shown once seating is finalized.`,
      };
    }
    case 'SEATING_ARRANGED_TOGETHER': {
      return {
        title: 'Both classes seated together',
        body: `${str(payload.arranged_by) || 'The other faculty member'} arranged the seats of both classes in ${str(payload.room_label) ? `room ${str(payload.room_label)}` : 'your shared room'}: ${q(str(payload.your_quiz_titles))} and ${q(str(payload.other_quiz_titles))}. ${payload.replaced ? 'Your earlier seating was replaced.' : 'Your seating is ready.'}${movedText(payload)} Check it and finalize it when you are happy with it.`,
      };
    }
    case 'ROOM_SHARE_CLOSED': {
      const room = str(payload.room_label);
      return {
        title: 'Room no longer shared',
        body: `${q(str(payload.requester_quiz_title))} no longer needs ${room ? `room ${room}` : 'the room'} at the time of ${q(str(payload.owner_quiz_title))}, so your agreement to share it has ended. Nothing for you to do.`,
      };
    }
    case 'ROOM_HOLD_RELEASED': {
      const quiz = str(payload.quiz_title);
      const when = [str(payload.hold_date), str(payload.start_time)].filter(Boolean).join(' ');
      return {
        title: 'Held rooms released',
        body: `The rooms held for "${quiz}"${when ? ` on ${when}` : ''} were released: ${releaseReasonText(payload.reason)} Availability will be checked again when you request rooms.`,
      };
    }
    case 'BACKUP_ROOM_USED': {
      const session = str(payload.session_name);
      return {
        title: 'Backup room used',
        body: `${str(payload.unavailable_room) ? `Room ${str(payload.unavailable_room)} was unavailable` : 'A held room was unavailable'}${
          session ? ` for "${session}"` : ''
        }, so the backup room ${str(payload.backup_room)} was used instead.`,
      };
    }
    case 'ROOM_REQUEST_SUBMITTED': {
      const count = Number(payload.room_count) || 0;
      return {
        title: 'More rooms requested',
        body: `${str(payload.faculty_name) || 'A faculty member'} asked for ${count > 0 ? `${count} more room${count === 1 ? '' : 's'}` : 'more rooms'} for "${str(
          payload.session_name,
        )}" during seating. Reason: ${str(payload.reason)} Review it under Room Requests.`,
      };
    }
    case 'ROOM_REQUEST_APPROVED': {
      const rooms = str(payload.rooms);
      return {
        title: 'More rooms approved',
        body: `Your request for more rooms for "${str(payload.session_name)}" was approved${
          rooms ? `: ${rooms} added` : ''
        }. Students in rooms that are not finalized were re-split — generate seating for those rooms again.${str(payload.note) ? ` Note: ${str(payload.note)}` : ''}`,
      };
    }
    case 'ROOM_REQUEST_REJECTED':
      return {
        title: 'More rooms declined',
        body: `Your request for more rooms for "${str(payload.session_name)}" was declined. Reason: ${str(payload.note)} Seating continues as before.`,
      };
    case 'INCIDENT_STATUS_UPDATED':
      // Admin notifications carry a complete, specific sentence (and title) written by
      // the incidents service; the generic wording is only the fallback for payloads without one.
      return {
        title: str(payload.title) || 'Incident update',
        body: str(payload.message) || `An incident concerning you has been updated to status ${str(payload.status)}.`,
      };
    case 'REPORT_READY': {
      const label = str(payload.report_label) || `${str(payload.report_type)} report`;
      const session = str(payload.session_name);
      return {
        title: 'Report ready',
        body: `Your ${label}${session ? ` for "${session}"` : ''} is ready to download.`,
      };
    }
    default: {
      const exhaustiveCheck: never = eventType;
      throw new Error(`Unknown notification event_type: ${String(exhaustiveCheck)}`);
    }
  }
}

function releaseReasonText(reason: unknown): string {
  return reason === 'SESSION_CANCELLED'
    ? 'the exam session was cancelled.'
    : reason === 'TIME_CHANGED'
      ? 'the exam session was created for a different date or time.'
      : 'they are no longer needed.';
}

function roleLabel(role: unknown): string {
  return role === 'LEAD_INVIGILATOR' ? 'lead invigilator' : role === 'ASSISTANT_INVIGILATOR' ? 'assistant invigilator' : 'an invigilator';
}

function str(value: unknown): string {
  return value === undefined || value === null ? '' : String(value);
}

/** Both classes were evened out between the rooms they share, so that they can alternate. */
function movedText(p: Record<string, unknown>): string {
  const [came, left] = [Number(p.moved_in ?? 0), Number(p.moved_out ?? 0)];
  const parts = [came > 0 ? `${came} of your students moved into this room` : '', left > 0 ? `${left} of your students moved to another room you share` : ''].filter(Boolean);
  return parts.length > 0 ? ` To let the classes alternate, ${parts.join(' and ')}.` : '';
}
