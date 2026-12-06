import { BadRequestException, Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { QuizStudentAssignmentStatus } from '@exam-sync/db';
import { ROSTER_VIEWS, RosterView, StudentAssignmentService } from './student-assignment.service';
import { AddRosterEntriesDto } from './dto/add-roster-entries.dto';
import { AddRosterEntryDto } from './dto/add-roster-entry.dto';
import { RemoveRosterEntryDto } from './dto/remove-roster-entry.dto';
import { AllowStudentsDto, DetainStudentsDto } from './dto/detain-students.dto';
import { StudentDetainService } from './student-detain.service';
import { Roles } from '../../common/auth/roles.decorator';
import { CurrentUser } from '../../common/auth/current-user.decorator';
import { AuthenticatedUser, ROLE } from '../../common/auth/auth.types';

/**
 * Matches API_CONTRACT.md "Student Assignment" — Phase 9's
 * `assign-students` and `roster` endpoints, nested under the same
 * `/exam-sessions` path Phase 8's `ExamSessionsController` owns (a
 * separate controller/module, since this domain owns its own table —
 * Nest allows multiple controllers to share a path prefix).
 */
@Controller('exam-sessions')
export class StudentAssignmentController {
  constructor(
    private readonly studentAssignmentService: StudentAssignmentService,
    private readonly studentDetainService: StudentDetainService,
  ) {}

  /** Detain students (not permitted to sit), with a reason. The session's faculty or an admin, before seating is finalized. */
  @Roles(ROLE.ADMIN, ROLE.FACULTY)
  @Post(':id/roster/detain')
  @HttpCode(200)
  detain(@Param('id') id: string, @Body() dto: DetainStudentsDto, @CurrentUser() actor: AuthenticatedUser) {
    return this.studentDetainService.detain(id, dto, actor);
  }

  /** Lift a detain so the students may sit again. Same rules as detain. */
  @Roles(ROLE.ADMIN, ROLE.FACULTY)
  @Post(':id/roster/allow')
  @HttpCode(200)
  allow(@Param('id') id: string, @Body() dto: AllowStudentsDto, @CurrentUser() actor: AuthenticatedUser) {
    return this.studentDetainService.allow(id, dto, actor);
  }

  /** `202 {job_id}` per API_CONTRACT.md — see this service's own header comment on why generation is synchronous-but-chunked rather than a real queued job in Phase 9. */
  /** FACULTY only, ownership-gated inside the service. */
  @Roles(ROLE.FACULTY)
  @Post(':id/assign-students')
  @HttpCode(202)
  async assignStudents(@Param('id') id: string, @CurrentUser() actor: AuthenticatedUser) {
    const { importJob, examSession } = await this.studentAssignmentService.assignStudents(id, actor);
    return {
      job_id: importJob.id,
      status: importJob.status,
      total_rows: importJob.totalRows,
      success_count: importJob.successCount,
      failure_count: importJob.failureCount,
      exam_session: examSession,
    };
  }

  @Roles(ROLE.ADMIN, ROLE.FACULTY)
  @Get(':id/roster')
  roster(
    @Param('id') id: string,
    @CurrentUser() actor: AuthenticatedUser,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
    @Query('status') status?: QuizStudentAssignmentStatus,
    @Query('detained') detained?: string,
    @Query('view') view?: string,
    @Query('q') q?: string,
  ) {
    if (view !== undefined && !ROSTER_VIEWS.includes(view as RosterView)) {
      throw new BadRequestException(`view must be one of: ${ROSTER_VIEWS.join(', ')}`);
    }
    return this.studentAssignmentService.getRoster(id, actor, {
      cursor,
      limit: limit ? parseInt(limit, 10) : undefined,
      status,
      detained: detained === 'true' ? true : detained === 'false' ? false : undefined,
      view: view as RosterView | undefined,
      q: q?.slice(0, 100),
    });
  }

  /** Students who could be added to one attached quiz, by section. FACULTY only, ownership-gated inside the service. */
  @Roles(ROLE.FACULTY)
  @Get(':id/roster/candidates')
  rosterCandidates(@Param('id') id: string, @Query('quiz_id', new ParseUUIDPipe()) quizId: string, @CurrentUser() actor: AuthenticatedUser) {
    return this.studentAssignmentService.getRosterCandidates(id, quizId, actor);
  }

  /** Add many students to one attached quiz; ones that can't be added are skipped and listed. FACULTY only. */
  @Roles(ROLE.FACULTY)
  @Post(':id/roster')
  @HttpCode(HttpStatus.OK)
  addRosterEntries(@Param('id') id: string, @Body() dto: AddRosterEntriesDto, @CurrentUser() actor: AuthenticatedUser) {
    return this.studentAssignmentService.addRosterEntries(id, dto, actor);
  }

  /** FACULTY only, ownership-gated inside the service. */
  @Roles(ROLE.FACULTY)
  @Post(':id/roster/:studentId')
  addRosterEntry(
    @Param('id') id: string,
    @Param('studentId') studentId: string,
    @Body() dto: AddRosterEntryDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.studentAssignmentService.addRosterEntry(id, studentId, dto, actor);
  }

  /** FACULTY only, ownership-gated inside the service. */
  @Roles(ROLE.FACULTY)
  @Delete(':id/roster/:studentId')
  removeRosterEntry(
    @Param('id') id: string,
    @Param('studentId') studentId: string,
    @Body() dto: RemoveRosterEntryDto,
    @CurrentUser() actor: AuthenticatedUser,
  ) {
    return this.studentAssignmentService.removeRosterEntry(id, studentId, dto, actor);
  }
}
