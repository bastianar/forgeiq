import argon2 from 'argon2';
import { z } from 'zod';

export const MIN_PASSWORD_LENGTH = 12;

export const newPasswordSchema = z.string().min(MIN_PASSWORD_LENGTH).max(128);

export function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, { type: argon2.argon2id });
}

export function verifyPassword(hash: string, password: string): Promise<boolean> {
  return argon2.verify(hash, password);
}
