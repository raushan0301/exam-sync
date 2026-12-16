import { Body, Controller, Get, HttpCode, HttpStatus, Param, Patch, Post, Query } from '@nestjs/common';
import { ExamSessionsService } from './exam-sessions.service';
import { ExamSessionOverviewService } from './exam-session-overview.service';
import { ExamSessionBoardService } from './exam-session-board.service';
import { ExamCalendarService } from './exam-calendar.service';
import { ExamSessionLiveService } from './exam-session-live.service';
import { CreateExamSessionDto } from './dto/create-exam-session.dto';
import { RescheduleExamSessionDto } from './dto/reschedule-exam-session.dto';
import { UpdateSessionQuizzesDto } from './dto/update-session-quizzes.dto';
import { PreviewSessionConflictsDto } from './dto/preview-session-conflicts.dto';
import { Roles } from '../../common/auth/roles.decorator';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { AuthenticatedUser, ROLE } from '../../common/auth/auth.types';

/**
 * Matches API_CONTRACT.md "Exam Sessions" — the Phase 8 subset (create,
 * quiz attach/detach, reschedule, cancel, GET one, GET conflicts), later
 * flipped from admin-authored to faculty-driven (see
 * ExamSessionOwnershipService's header comment): FACULTY now exclusively
 * drives every mutating action here for sessions built from their own
 * quizzes; ADMIN keeps full read-only visibility (`GET :id`, `GET
 * :id/conflicts`) across every session, unscoped. `assign-students`,
 * `roster`, `rooms/allocate`, `seating/*`, `invigilators` etc. from that
 * same doc section live in later-phase modules and got the identical
 * ADMIN->FACULTY + ownership-gating treatment there.
 */
@Controller('exam-sessions')
export class ExamSessionsController {
  constructor(
    private readonly examSessionsService: ExamSessionsService,
    private readonly overviewService: ExamSessionOverviewService,
    private readonly boardService: ExamSessionBoardService,
    private readonly liveService: ExamSessionLiveService,
    private readonly calendarService: ExamCalendarService,
  ) {}

  /**
   * FACULTY only (ADMIN lost write access to the lifecycle entirely). No
   * `quiz_id` is required at creation — see `create()`'s own comment on
   * why a bare, momentarily-unowned DRAFT is the smaller, contract-
   * compatible choice; the FIRST quiz attach (`PATCH :id/quizzes`) is
   * where ownership actually gets enforced.
   */
  @Roles(ROLE.FACULTY)
  @Post()
  create(@Body() dto: CreateExamSessionDto, @CurrentUser() actor: AuthenticatedUser) {
    return this.examSessionsService.create(dto, actor);
  }

  /** Dry-run conflict check for a session not created yet (the "New exam session" wizard's review step). Writes nothing. */
  @Roles(ROLE.FACULTY)
  @Post('conflict-preview')
  @HttpCode(HttpStatus.OK)
  conflictPreview(@Body() dto: PreviewSessionConflictsDto, @CurrentUser() actor: AuthenticatedUser) {
    return this.examSessionsService.previewConflicts(dto, actor);
  }

  /**
   * The Exam Sessions list page in one call: summary counts, one tab of enriched rows (cursor-paginated) and subject
   * filter options. Same scoping as `GET /exam-sessions`. Declared before `:id` so "board" is not taken for an id.
   */
  @Roles(ROLE.ADMIN, ROLE.FACULTY)
  @Get('board')
  board(
    @CurrentUser() actor: AuthenticatedUser,
    @Query('tab') tab?: string,
    @Query('q') q?: string,
    @Query('status') status?: string,
    @Query('subjectId') subjectId?: string,
    @Query('range') range?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    return this.boardService.getBoard(actor, { tab, q, status, subjectId, range, cursor, limit: limit ? parseInt(limit, 10) : undefined });
  }

  /**
   * Every faculty's exams between two dates (at most 184 days), with holidays, for choosing a date. Not scoped to the caller: it
   * carries only subject, batches, time and teacher. Declared before `:id` like `board`.
   */
  @Roles(ROLE.ADMIN, ROLE.FACULTY)
  @Get('calendar')
  calendar(@CurrentUser() actor: AuthenticatedUser, @Query('from') from?: string, @Query('to') to?: string) {
    return this.calendarService.getCalendar(actor, from, to);
  }

  /** "scoped" per API_CONTRACT.md — resolved inside the service (ADMIN sees any session, unscoped; FACULTY sees a session iff they own/co-instruct an attached quiz). */
  @Roles(ROLE.ADMIN, ROLE.FACULTY)
  @Get(':id')
  findOne(@Param('id') id: string, @CurrentUser() actor: AuthenticatedUser) {
    return this.examSessionsService.getDetail(id, actor);
  }

  /** Counts + recent activity for the session detail page's Overview — same scoping as `GET :id`. */
  @Roles(ROLE.ADMIN, ROLE.FACULTY)
  @Get(':id/overview')
  overview(@Param('id') id: string, @CurrentUser() actor: AuthenticatedUser) {
    return this.overviewService.getOverview(id, actor);
  }

  /** Exam-day monitor: per-room attendance counts, invigilators and incident counts, plus the newest incidents — same scoping as `GET :id`. */
  @Roles(ROLE.ADMIN, ROLE.FACULTY)
  @Get(':id/live')
  live(@Param('id') id: string, @CurrentUser() actor: AuthenticatedUser) {
    return this.liveService.getLive(id, actor);
  }

  /**
   * `GET /exam-sessions` — added for the faculty "My Exam Sessions" list
   * and the new admin read-only "all scheduled sessions" dashboard; not
   * part of the original API_CONTRACT.md Phase 8 subset. ADMIN sees every
   * session, unscoped; FACULTY sees only sessions where they own/co-
   * instruct at least one actively-attached quiz.
   */
  @Roles(ROLE.ADMIN, ROLE.FACULTY)
  @Get()
  list(@CurrentUser() actor: AuthenticatedUser, @Query('cursor') cursor?: string, @Query('limit') limit?: string) {
    return this.examSessionsService.list(actor, {
      cursor,
      limit: limit ? parseInt(limit, 10) : undefined,
    });
  }

  /** FACULTY only, ownership-gated inside the service (own-or-co-instruct at least one currently active attachment, except on a brand-new session's first attach). */
  @Roles(ROLE.FACULTY)
  @Patch(':id/quizzes')
  updateQuizzes(@Param('id') id: string, @Body() dto: UpdateSessionQuizzesDto, @CurrentUser() actor: AuthenticatedUser) {
    return this.examSessionsService.attachAndDetachQuizzes(id, dto, actor);
  }

  /** FACULTY only, ownership-gated inside the service (404 if the session exists but isn't theirs — mirrors quizzes.service.ts's own PATCH convention). */
  @Roles(ROLE.FACULTY)
  @Post(':id/reschedule')
  reschedule(@Param('id') id: string, @Body() dto: RescheduleExamSessionDto, @CurrentUser() actor: AuthenticatedUser) {
    return this.examSessionsService.reschedule(id, dto, actor);
  }

  /** Same scoping as `GET :id` (ADMIN unscoped, FACULTY owner/co-instructor only) — previously ADMIN-only with no scoping at all. */
  @Roles(ROLE.ADMIN, ROLE.FACULTY)
  @Get(':id/conflicts')
  conflicts(@Param('id') id: string, @CurrentUser() actor: AuthenticatedUser) {
    return this.examSessionsService.getConflicts(id, actor);
  }
}
