import { Controller, Get, NotFoundException, Param } from '@nestjs/common';
import { ImportJobsService } from './import-jobs.service';
import { Roles } from '../auth/roles.decorator';
import { AuthenticatedUser, ROLE } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';

/**
 * `GET /import-jobs/{id}` (API_CONTRACT.md, referenced from Students'
 * bulk-import row) — generic across every resource type. ADMIN reads any job; FACULTY only the jobs they started
 * (`POST /enrollments/bulk` is open to them) — anyone else's job is 404, never 403.
 */
@Controller('import-jobs')
export class ImportJobsController {
  constructor(private readonly importJobsService: ImportJobsService) {}

  @Roles(ROLE.ADMIN, ROLE.FACULTY)
  @Get(':id')
  async findOne(@Param('id') id: string, @CurrentUser() actor: AuthenticatedUser) {
    const job = await this.importJobsService.findById(id);
    if (!actor.roles.includes(ROLE.ADMIN) && job.createdByUserId !== actor.id) throw new NotFoundException();
    return job;
  }
}
