import { Request, Response, NextFunction } from 'express';
import { ZodError, ZodType } from 'zod';

interface ValidateOptions {
  /**
   * Replace req.body with the parsed value, dropping unknown properties. Off by default because
   * some older schemas (e.g. event creation) don't list every field their handlers read.
   */
  strip?: boolean;
}

export const validate = (schema: ZodType, options: ValidateOptions = {}) => (req: Request, res: Response, next: NextFunction) => {
  const parsed = schema.safeParse({ body: req.body, query: req.query, params: req.params });
  if (!parsed.success) {
    const issues = (parsed.error as ZodError).issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
    res.status(422).json({ error: 'Some fields are missing or invalid.', issues });
    return;
  }
  if (options.strip) req.body = (parsed.data as { body: unknown }).body;
  next();
};
