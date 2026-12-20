# Modo sin conexión

## Qué puedes hacer sin conexión

| Acción | Offline |
|---|---|
| Abrir la app (instalada o en el navegador) | ✅ se carga desde el Service Worker |
| Ver grupos, gastos, saldos, fondo y resumen **ya visitados** | ✅ copia local, marcada como «datos guardados» |
| Añadir / editar / borrar gastos | ✅ |
| Aportar o retirar del fondo, registrar o borrar pagos | ✅ |
| Saldos y «cómo liquidar» | ✅ estimados al instante con tus cambios pendientes |
| Crear grupos, unirse por invitación, gestionar miembros, ajustes, perfil, claves de acceso, tokens, administración, avisos push | ❌ necesitan conexión (la app te lo dice) |
| Iniciar sesión por primera vez | ❌ |

## Cómo funciona

1. **Caché de la aplicación.** El Service Worker guarda toda la interfaz en una caché *versionada* (el servidor sustituye la versión por un hash del contenido de `public/` y `shared/`). La instalación es atómica: nunca se mezclan versiones. Al haber una nueva aparece «Hay una versión nueva · Actualizar».
2. **Caché de datos.** Las lecturas `GET /api/...` se guardan en IndexedDB (por usuario). Con red siempre manda el servidor; sin red se muestra la copia.
3. **Cola de cambios (outbox).** Cada cambio es una operación con un `client_id` (UUID). Se guarda en IndexedDB y se envía a `POST /api/sync` en cuanto hay red (evento `online`, al abrir/volver a la app, cada 8 s sondeando y *Background Sync* donde existe).
4. **Idempotencia.** El servidor memoriza el resultado de cada `client_id`. Si la conexión se corta *a mitad* de la sincronización, el reintento no duplica nada (hay una prueba E2E que fuerza justo ese corte).
5. **Fusión de operaciones.** Crear + editar un gasto aún no sincronizado es una sola operación; crear + borrar no envía nada.
6. **Cálculo local.** `shared/finance.js` recalcula saldos con los datos cacheados más los cambios pendientes, con el mismo código del servidor.

## Conflictos

Cada gasto tiene un número de `version`. Si editas o borras sin conexión un gasto que otra persona cambió mientras tanto, el servidor lo detecta y **no pisa nada**. La app muestra «⚠️ cambios por revisar» y, para cada uno, te deja elegir:

- *Quedarme con lo del servidor* (descarta tu cambio) o *Aplicar mi cambio igualmente*.
- Si alguien borró el gasto que editabas: *Descartar* o *Crear como gasto nuevo*.
- Si el servidor rechaza algo (p. ej. te quitaron del grupo): ver el motivo, *Reintentar* o *Descartar*.

Las altas, aportaciones y pagos nuevos no entran en conflicto (son añadidos).

## Límites y seguridad

- **Datos en el dispositivo.** La copia local está en IndexedDB **sin cifrar** (como cualquier PWA). Se borra por completo al cerrar sesión (la app avisa si hay cambios sin sincronizar) y al entrar otra persona en ese dispositivo.
- **Sesión caducada.** Si caduca mientras estás offline, tus cambios se conservan; al volver a entrar con la misma cuenta se sincronizan.
- **iOS.** Safari no tiene *Background Sync*: la cola se vacía al abrir la app o recuperar la red.
- **Reloj.** La fecha de un gasto es la que eliges tú; el orden de sincronización es el orden en que lo registraste.
- **Permisos.** Se comprueban en el servidor al sincronizar: si ya no tienes permiso, el cambio se rechaza y te lo muestra.
