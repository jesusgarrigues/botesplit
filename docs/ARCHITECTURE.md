# Arquitectura

Una sola aplicación Node.js (sin paso de compilación) con SQLite embebido. Pensada para autohospedar en un contenedor pequeño: una instancia, un volumen.

```
escote/
├─ shared/finance.js      Lógica financiera PURA (reparto, saldos, liquidación). Se ejecuta igual en servidor y navegador.
├─ src/
│  ├─ config.js           Configuración por entorno (única lectura de process.env)
│  ├─ app.js              Ensambla Fastify: cabeceras, CSP, límites de tasa, rutas, estáticos, /sw.js versionado
│  ├─ server.js           Arranque, tareas periódicas, apagado ordenado
│  ├─ db/                 Conexión SQLite + migraciones versionadas (migrations/NNN_*.sql, PRAGMA user_version)
│  ├─ lib/                crypto (scrypt, AES-GCM), errores HTTP, validación (zod)
│  ├─ services/           Reglas de negocio: auth/sesiones, groups, ledger, sync, notify, accounts, audit
│  ├─ routes/             Capa HTTP fina por dominio: auth, passkeys, oidc, me, groups, admin, mcp
│  └─ mcp/tools.js        Herramientas MCP (solo lectura)
├─ public/                PWA sin build: ES modules, IndexedDB, Service Worker
│  ├─ store.js idb.js     Capa de datos: caché, cola de cambios (outbox), sincronización
│  └─ views/ …            Vistas
└─ test/                  unit · api (app.inject) · e2e (Chrome real)
```

## Principios

1. **Rutas finas, servicios con las reglas.** Una ruta valida la entrada (zod), llama a un servicio y responde. Los permisos se comprueban en el servicio, nunca solo en la interfaz.
2. **Una sola vía de escritura del libro.** Gastos, fondo y pagos se escriben únicamente por `POST /api/sync` (operaciones idempotentes con `client_id`). Online y offline usan el mismo camino: menos superficie, mismo comportamiento.
3. **Lógica financiera compartida.** `shared/finance.js` es puro y sin dependencias: el cliente recalcula saldos sin conexión con el mismo código que el servidor. Tiene pruebas de propiedades (los repartos suman siempre exactamente el total; los saldos suman cero).
4. **Importes en céntimos enteros.** Nunca coma flotante para dinero.
5. **Esquema evolutivo.** Cambios de esquema = nueva migración `NNN_descripcion.sql`; nunca se edita una ya publicada.
6. **Sin build, pocas dependencias.** Cada dependencia es superficie de ataque y mantenimiento. Runtime: fastify (+helmet, rate-limit, static), zod, openid-client, @simplewebauthn/server, web-push.

## Modelo de datos (resumen)

`users` ─< `members` >─ `groups`; `expenses` ─< `shares`; `pool_moves`; `settlements`. Un **miembro** puede no tener cuenta (`user_id` nulo) y vincularse después. El **fondo común** se modela como un participante más: el saldo del fondo es `aportaciones − retiradas − gastos pagados desde el fondo` y la suma de saldos de miembros es siempre igual al saldo del fondo.
Otras: `sessions`, `passkeys`, `oidc_providers` (secreto cifrado), `identities`, `api_tokens` (solo hash), `notifications`, `push_subs`, `client_ops` (idempotencia), `audit_log`.

## Flujo de una escritura

```
cliente ── mutate(op) ──► outbox (IndexedDB) ──► POST /api/sync ──► services/sync ──► services/ledger ──► SQLite
                              ▲ offline: se queda                       │ client_ops (resultado memorizado → idempotente)
                              └── respuesta: ok | conflict | error ◄────┘
```

## Decisiones y límites conocidos

- **SQLite, una instancia.** Simplicidad operativa. Sin escalado horizontal; los límites de tasa y bloqueos de login están en memoria (se reinician con el proceso).
- **`node:sqlite`** (Node ≥ 22.5) en lugar de un addon nativo: sin compilación, imágenes pequeñas y multi-arquitectura triviales. Es una API aún marcada como experimental en Node 22; está aislada en `src/db/index.js`.
- **Sin paginación** en `/api/groups/:id/data`: un grupo con decenas de miles de gastos sería lento. Ver issues.
- Cada decisión importante nueva debería quedar como un ADR breve en `docs/adr/`.
