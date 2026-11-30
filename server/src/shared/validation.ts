import { z } from 'zod';
import { badRequest } from './errors';

export function parse<T extends z.ZodType>(schema: T, input: unknown): z.infer<T> {
  const result = schema.safeParse(input);
  if (!result.success) {
    const issue = result.error.issues[0];
    const field = issue?.path.join('.');
    throw badRequest(field ? `${field}: ${issue.message}` : (issue?.message ?? 'Invalid input'), 'validation');
  }
  return result.data;
}

export const idParam = z.coerce.number().int().positive();
