# Contribuir a Escote

¡Gracias por querer ayudar! Esta guía es corta a propósito.

## Antes de empezar

- **Bugs y propuestas**: usa las [plantillas de incidencias](https://github.com/jesusgarrigues/escote/issues/new/choose). Busca antes por si ya existe.
- **Dudas y charla**: [Discussions](https://github.com/jesusgarrigues/escote/discussions).
- **Vulnerabilidades**: **no** en público → [SECURITY.md](SECURITY.md).
- Para cambios grandes, abre primero una incidencia y acordamos el enfoque. Las que llevan `good first issue` o `help wanted` son buen punto de partida.

## Entorno

```bash
npm install
npm start        # http://localhost:3000
npm test         # unitarias + API (rápidas, sin navegador)
npm run test:e2e # E2E con Chrome (offline, passkeys, OIDC, accesibilidad)
npm run lint
```

Node ≥ 22.5.

## Cómo trabajamos

1. Haz *fork* y crea una rama desde `main`: `feat/…`, `fix/…`, `docs/…`.
2. **Commits** con [Conventional Commits](https://www.conventionalcommits.org/es/): `feat: …`, `fix: …`, `docs: …`, `test: …`, `refactor: …`, `chore: …`. Marca `!` o `BREAKING CHANGE:` si rompe compatibilidad.
3. **Pruebas**: todo cambio de comportamiento lleva su prueba. Los *bugs* se corrigen con una prueba que primero falla.
4. **PR** pequeño y enfocado, con la plantilla rellena. El CI (lint, pruebas, E2E, CodeQL, escaneo) debe pasar. Se aprueba con una revisión.
5. Se fusiona con *squash*; el título del PR es el mensaje del commit.

## Reglas de código

- Las **rutas son finas**; las reglas viven en `src/services/`. Los permisos se comprueban en el servicio.
- **Toda entrada** se valida con zod. **SQL siempre parametrizado.** Importes en céntimos enteros.
- La lógica financiera va en `shared/finance.js` (pura, sin E/S).
- **Esquema**: nueva migración `src/db/migrations/NNN_nombre.sql`; nunca edites una publicada.
- **Interfaz**: escapa con `esc()` todo dato dinámico; nada de scripts en línea (la CSP lo bloquea); cada pantalla nueva debe pasar el chequeo de accesibilidad (añádela a la prueba E2E).
- **Seguridad**: si tocas autenticación, sesiones, permisos, MCP o cabeceras, explícalo en el PR y añade pruebas negativas (lo que NO debe poder hacerse).
- Español en la interfaz y la documentación; inglés o español en el código y los comentarios, pero con coherencia dentro de cada fichero.

## Etiquetas de incidencias

`bug` · `enhancement` · `security` · `accessibility` · `offline` · `docs` · `good first issue` · `help wanted` · `needs-triage` · `blocked` · `wontfix` · `duplicate`. Prioridad: `P0` (bloquea/seguridad) · `P1` · `P2` · `P3`. Área: `area:auth` · `area:groups` · `area:pool` · `area:mcp` · `area:pwa` · `area:admin` · `area:docker` · `area:ci`.

## Publicación de versiones (mantenedores)

Se etiqueta `vX.Y.Z` en `main`: el flujo *Release* construye la imagen multi-arquitectura, la publica en Docker Hub y GHCR con SBOM y procedencia, y crea la *release* de GitHub con las notas del CHANGELOG.
