import { Module } from '@nestjs/common';
import { ExamSessionsController } from './exam-sessions.controller';
import { ExamSessionsService } from './exam-sessions.service';
import { ExamSessionOverviewService } from './exam-session-overview.service';
import { ExamSessionBoardService } from './exam-session-board.service';
import { ExamCalendarService } from './exam-calendar.service';
import { ExamSessionLiveService } from './exam-session-live.service';
import { ExamSessionsAccessRepository } from './exam-sessions-access.repository';
import { ExamSessionOwnershipService } from './exam-session-ownership.service';
import { ExamSessionSuspensionController } from './exam-session-suspension.controller';
import { ExamSessionSuspensionService } from './exam-session-suspension.service';
import { ConflictEngineModule } from '../conflict-engine';
import { FacultyModule } from '../faculty';
import { QuizModule } from '../quiz';

/**
 * ExamSessionModule — Phase 8 (replaces the Phase 0 empty skeleton). Owns
 * `exam_sessions` + `exam_session_quizzes`. Imports ConflictEngineModule
 * (the Phase 8 STUB — see that module's header comment), FacultyModule
 * (resource-level "does this faculty own an attached quiz" scoping), and
 * QuizModule (validating/fetching quizzes being attached, through
 * QuizzesService rather than reaching into the quizzes table directly —
 * the same sanctioned cross-module pattern used everywhere else).
 */
@Module({
  imports: [ConflictEngineModule, FacultyModule, QuizModule],
  controllers: [ExamSessionsController, ExamSessionSuspensionController],
  providers: [
    ExamSessionsService,
    ExamSessionOverviewService,
    ExamSessionBoardService,
    ExamCalendarService,
    ExamSessionLiveService,
    ExamSessionsAccessRepository,
    ExamSessionOwnershipService,
    ExamSessionSuspensionService,
  ],
  exports: [ExamSessionsService, ExamSessionOwnershipService, ExamCalendarService],
})
export class ExamSessionModule {}
