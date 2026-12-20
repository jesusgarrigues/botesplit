import { z } from 'zod';
import { bad } from './errors.js';

export { z };

/** Valida `data` con un esquema zod; lanza 400 con un mensaje legible (sin filtrar detalles internos). */
export function parse(schema, data) {
  const r = schema.safeParse(data ?? {});
  if (!r.success) {
    const i = r.error.issues[0];
    const field = i.path.join('.');
    throw bad(i.message && !i.message.startsWith('Invalid') ? i.message : `Dato no válido${field ? `: ${field}` : ''}`);
  }
  return r.data;
}

export const text = (max, { min = 0 } = {}) => z.string().trim().min(min, 'Falta un dato obligatorio').max(max, `Máximo ${max} caracteres`);
export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha no válida').refine((d) => !Number.isNaN(Date.parse(d)), 'Fecha no válida');
export const id = z.coerce.number().int().positive();
export const currency = z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'Moneda no válida');
export const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Color no válido');
