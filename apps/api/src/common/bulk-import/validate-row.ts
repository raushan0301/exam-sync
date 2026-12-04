import { BadRequestException } from '@nestjs/common';
import { plainToInstance, ClassConstructor } from 'class-transformer';
import { validate, ValidationError } from 'class-validator';

function messages(errors: ValidationError[]): string[] {
  return errors.flatMap((e) => [...Object.values(e.constraints ?? {}), ...messages(e.children ?? [])]);
}

/**
 * Bulk-import rows skip the HTTP ValidationPipe (they are built in code from spreadsheet cells), so run the SAME DTO
 * rules the single-create endpoint enforces: a blank code or a bad email fails that row instead of being saved.
 */
export async function assertValidImportRow<T extends object>(dtoClass: ClassConstructor<T>, dto: T): Promise<void> {
  const errors = await validate(plainToInstance(dtoClass, dto) as object, { whitelist: true });
  if (errors.length > 0) throw new BadRequestException(messages(errors).join('; '));
}
