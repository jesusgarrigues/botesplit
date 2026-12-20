# Estándares aplicados

Escote se ha diseñado contra estándares públicos, y lo que se puede comprobar automáticamente se comprueba en CI. Al final hay una lista honesta de lo que **no** está cubierto todavía (cada punto es una incidencia abierta).

## Seguridad

Referencias: [OWASP ASVS](https://owasp.org/www-project-application-security-verification-standard/) (objetivo: nivel 2), OWASP Top 10 (2021), OWASP Cheat Sheets, NIST SP 800-63B, RFC 9700 (OAuth 2.0 Security BCP), WebAuthn, CIS Docker Benchmark, RGPD.

| Riesgo / control | Implementación | Verificación |
|---|---|---|
| **A01 Control de acceso** | Permisos en servicios, no en la UI. Quien no es miembro recibe 404 (no se revela que el grupo existe). Admin = zona separada; el MCP nunca la alcanza | `ledger.test.js` (aislamiento, IDOR, roles), `admin-mcp.test.js` |
| **A02 Criptografía** | scrypt N=2¹⁵ r=8 p=3 (cheat sheet de OWASP) con parámetros embebidos y re-hash automático; AES-256-GCM para secretos OIDC; tokens y sesiones solo como SHA-256; `crypto` de Node, nada casero | `security.test.js`, `admin-mcp.test.js` (secreto cifrado y jamás devuelto) |
| **A03 Inyección / XSS** | SQL siempre parametrizado; esquemas zod en toda entrada; la interfaz escapa todo dato dinámico; **CSP** `script-src 'self'` (sin scripts en línea), `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'none'` | `security.test.js` (cabeceras), E2E sin errores de consola |
| **A04 Diseño inseguro** | Una sola vía de escritura, idempotente y con versionado optimista; límites de tamaño y de cantidad; modelo de amenazas en este documento | `ledger.test.js` |
| **A05 Configuración** | Cabeceras con Helmet, HSTS en HTTPS, `Permissions-Policy`, `Referrer-Policy: no-referrer`, `no-store` en la API; contenedor sin root, `read_only`, `cap_drop: ALL`, `no-new-privileges`; puerto solo en `127.0.0.1` por defecto | `security.test.js`; Trivy en CI |
| **A06 Componentes vulnerables** | Pocas dependencias, `package-lock.json`, `npm ci`, Dependabot, `npm audit`, Trivy sobre la imagen, SBOM en cada versión | CI |
| **A07 Autenticación** | Política NIST 800-63B (≥10, sin reglas de composición, lista de comunes, ≤128); mismo error y mismo coste exista o no el usuario; límite por IP+usuario y por ruta; **WebAuthn con verificación de usuario obligatoria** (resistente a *phishing*); OIDC con PKCE+`state`+`nonce` y solo emails verificados | `security.test.js`, E2E passkeys y OIDC |
| **Sesiones** | Cookie `HttpOnly`, `SameSite=Lax`, `Secure` y prefijo `__Host-` en HTTPS; token aleatorio de 256 bits; caducidad absoluta (30 d) e inactiva (14 d); lista y cierre de sesiones; cambiar contraseña cierra las demás | `security.test.js` |
| **CSRF** | Cabecera propia obligatoria + `Sec-Fetch-Site` + `Origin` coherentes con el host + `SameSite` | `security.test.js` |
| **A08 Integridad** | Imagen con atestación de procedencia y SBOM; Service Worker versionado por hash (sin versiones mezcladas) | CI |
| **A09 Registro** | Auditoría (accesos fallidos, cambios de contraseña, tokens, acciones de admin) en la app; logs con cookies y cabeceras de autorización **redactadas** | `admin-mcp.test.js` |
| **A10 SSRF** | El endpoint *push* lo aporta el cliente: solo HTTPS, sin credenciales, puerto 443 y hosts de servicios push conocidos (`PUSH_HOSTS`). El emisor OIDC lo fija solo el admin | `security.test.js` |
| **MCP** | Solo lectura (`readOnlyHint`), token personal con caducidad, solo grupos del dueño, nunca cookies, límite de tasa; las instrucciones advierten de que el contenido de usuario es dato, no instrucciones (*prompt injection*) | `admin-mcp.test.js` |
| **Privacidad (RGPD)** | Exportar mis datos (art. 15/20); eliminar cuenta (art. 17) con anonimización; minimización (sin analítica, sin terceros); auditoría con retención de 180 días | `admin-mcp.test.js` |

### Modelo de amenazas (resumen)

| Activo | Amenaza | Mitigación |
|---|---|---|
| Cuentas | Fuerza bruta / *credential stuffing* | Límites, política de contraseñas, passkeys, auditoría |
| Datos de otros grupos | IDOR, escalada de privilegios | 404 uniforme, comprobación en servicio, pruebas de aislamiento |
| Sesión | Robo por XSS / CSRF | CSP estricta, `HttpOnly`, CSRF multicapa |
| Tokens MCP | Fuga | Solo hash en BD, solo lectura, caducidad, revocables |
| Secretos OIDC | Robo de la base de datos | Cifrado AES-GCM con clave fuera de la BD (`ESCOTE_SECRET_KEY`) |
| Dispositivo perdido | Lectura de la copia offline | Borrado al cerrar sesión; sesión revocable (no borra el dispositivo remoto, ver límites) |
| Servidor | SSRF vía *push*/OIDC | Lista de hosts permitidos |
| Cadena de suministro | Dependencia comprometida | Lockfile, `npm ci --ignore-scripts`, Dependabot, SBOM, Trivy |

## Usabilidad y accesibilidad

Referencias: **WCAG 2.2 nivel AA**, heurísticas de Nielsen, Apple HIG / Material (objetivos táctiles), criterios de instalabilidad PWA.

| Principio | Aplicación |
|---|---|
| Perceptible | Contraste AA (corregido tras la primera auditoría), no depender solo del color (los saldos llevan signo y texto «te deben/debes»), `prefers-color-scheme` y modo oscuro, `forced-colors`, texto escalable |
| Operable | Todo con teclado; *skip link*; foco visible (3 px); diálogos con foco atrapado, `Esc` y retorno del foco; pestañas con flechas; objetivos táctiles ≥ 44 px (≥ 36 px en botones pequeños, por encima del mínimo de 24 px de WCAG 2.2); `prefers-reduced-motion` |
| Comprensible | Idioma `es`, etiquetas asociadas a cada campo, errores en el propio formulario con `role="alert"`, confirmación antes de acciones destructivas, ayuda en contexto (p. ej. suma de porcentajes/importes en vivo) |
| Robusto | HTML semántico (`header`, `main`, `nav`), roles ARIA solo donde hacen falta, regiones de aviso (`aria-live`) |
| Visibilidad del estado (Nielsen 1) | Barra de conexión persistente: sin conexión / sincronizando / por revisar; etiquetas «⏳ pendiente» en cada elemento no sincronizado |
| Prevención de errores (Nielsen 5) | Validación al escribir y en el servidor; los conflictos nunca se resuelven en silencio |
| Móvil primero | Diseño pensado para el pulgar (acción principal fija abajo), PWA instalable, teclado numérico (`inputmode="decimal"`) |

**Verificación:** `axe-core` (reglas WCAG 2.0/2.1/2.2 A y AA) se ejecuta en la prueba E2E sobre **~15 pantallas y estados** (registro, grupos, cada pestaña, modales, modo offline con pendientes, conflictos, perfil, las 5 pestañas de administración, avisos). Su primera pasada encontró 3 fallos reales (contraste, etiquetas de casillas, región desplazable) que se corrigieron.

## Programación y operación

| Práctica | Aplicación |
|---|---|
| [Twelve-Factor](https://12factor.net) | Configuración solo por entorno, logs a stdout, procesos desechables con apagado ordenado, paridad dev/prod (misma imagen) |
| Semver + Conventional Commits | `feat:`, `fix:`, `docs:`… ; versiones `vX.Y.Z` publican la imagen; [CHANGELOG](../CHANGELOG.md) |
| Pirámide de pruebas | Unitarias (lógica pura, con pruebas de propiedades) → API sin red (`app.inject`) → E2E con navegador real |
| Calidad estática | ESLint (incl. `eqeqeq`, `no-eval`), CodeQL |
| Datos | Migraciones versionadas y transaccionales, claves foráneas activas, `CHECK` en importes, importes en céntimos enteros |
| Imágenes | Multi-etapa, multi-arquitectura, etiquetas OCI, `HEALTHCHECK`, `tini` como init, SBOM y procedencia |
| Dependencias | Mínimas y justificadas; sin paso de compilación |

## Lo que NO está cubierto todavía (honestidad)

Cada punto tiene incidencia abierta en el repositorio.

- **Accesibilidad**: axe detecta una parte de los problemas; falta una pasada manual con VoiceOver/TalkBack/NVDA.
- **Segundo factor** para cuentas solo con contraseña (TOTP). Las passkeys ya son resistentes a *phishing*.
- **Límites de tasa persistentes** (hoy en memoria, se reinician con el proceso).
- **Argon2id** (Node 24 lo incluye); hoy scrypt con parámetros OWASP.
- **CSP `style-src 'unsafe-inline'`** por los estilos en línea de la interfaz (los scripts sí están bloqueados).
- **Cifrado de la copia offline** en el dispositivo (IndexedDB sin cifrar).
- **Email** (recuperación de contraseña, avisos): no hay SMTP; un administrador puede restablecer contraseñas.
- **Pruebas de carga** y paginación para grupos muy grandes.
- **Internacionalización**: la interfaz solo está en español.
