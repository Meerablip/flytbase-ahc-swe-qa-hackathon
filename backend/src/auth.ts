import { createHash, timingSafeEqual } from 'node:crypto';
import type { RequestHandler } from 'express';

const digest = (s: string) => createHash('sha256').update(s).digest();

/** An empty configured key leaves the operator side open (the starter's behaviour, used by its tests). */
export function operatorKeyMatches(expected: string | undefined, given: unknown): boolean {
  if (!expected) return true;
  return typeof given === 'string' && timingSafeEqual(digest(expected), digest(given));
}

export function requireOperator(expected: string | undefined): RequestHandler {
  return (req, res, next) => {
    if (operatorKeyMatches(expected, req.get('x-operator-key'))) return next();
    res.status(401).json({ error: 'operator key required' });
  };
}
