import { BadRequestException } from '@nestjs/common';
import { assertValidImportRow } from './validate-row';
import { CreateDepartmentDto } from '../../modules/academic-structure/dto/create-department.dto';
import { CreateStudentDto } from '../../modules/students/dto/create-student.dto';

describe('assertValidImportRow — bulk-import rows get the same checks as the create form', () => {
  it('rejects a department row with a blank code', async () => {
    await expect(assertValidImportRow(CreateDepartmentDto, { code: '', name: 'Physics' })).rejects.toThrow(BadRequestException);
  });

  it('rejects a student row with a malformed email', async () => {
    const row = { name: 'Ada', email: 'not-an-email', program_id: '22222222-2222-4222-8222-222222222222', batch_id: '33333333-3333-4333-8333-333333333333', roll_number: 'R1' };
    await expect(assertValidImportRow(CreateStudentDto, row)).rejects.toThrow(/email/);
  });

  it('accepts a valid row', async () => {
    await expect(assertValidImportRow(CreateDepartmentDto, { code: 'PHY', name: 'Physics' })).resolves.toBeUndefined();
  });
});
