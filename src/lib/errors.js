export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export const bad = (m = 'Petición no válida') => new HttpError(400, m);
export const unauthorized = (m = 'Sesión no iniciada') => new HttpError(401, m);
export const forbidden = (m = 'No tienes permiso') => new HttpError(403, m);
export const notFound = (m = 'No encontrado') => new HttpError(404, m);
export const conflict = (m = 'Conflicto') => new HttpError(409, m);
