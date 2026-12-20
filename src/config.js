import path from 'node:path';

const bool = (v, d) => (v === undefined || v === '' ? d : ['1', 'true', 'yes', 'on'].includes(String(v).toLowerCase()));

export const config = {
  port: Number(process.env.PORT) || 3000,
  dataDir: path.resolve(process.env.DATA_DIR || 'data'),
  /** URL pública (https://…). Define el origen de WebAuthn, de las URLs OIDC y si las cookies son `Secure`. */
  appUrl: (process.env.APP_URL || '').replace(/\/$/, ''),
  /** Confiar en X-Forwarded-* (solo si hay un proxy inverso de confianza delante). */
  trustProxy: bool(process.env.TRUST_PROXY, false),
  logLevel: process.env.LOG_LEVEL || 'info',
  vapidSubject: process.env.VAPID_SUBJECT || 'mailto:admin@example.invalid',
  secretKey: process.env.ESCOTE_SECRET_KEY || '', // 32 bytes en base64; si falta se genera en DATA_DIR
  adminUser: process.env.ADMIN_USER || '',
  adminPassword: process.env.ADMIN_PASSWORD || '',
  /** Hosts de servicios push permitidos (mitiga SSRF: el endpoint lo aporta el cliente). */
  pushHosts: (process.env.PUSH_HOSTS || 'fcm.googleapis.com,.push.services.mozilla.com,.push.apple.com,.notify.windows.com,.googleapis.com').split(',').map((s) => s.trim()).filter(Boolean),
  sessionAbsoluteDays: 30,
  sessionIdleDays: 14,
};
export const isSecureDeployment = config.appUrl.startsWith('https://');
