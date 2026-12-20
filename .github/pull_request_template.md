## Qué cambia y por qué
<!-- Enlaza la incidencia: Closes #123 -->

## Tipo
- [ ] `fix` (corrige un error) · [ ] `feat` (funcionalidad) · [ ] `docs` · [ ] `refactor` · [ ] `chore`
- [ ] Cambio que rompe compatibilidad

## Lista de comprobación
- [ ] Pruebas nuevas o actualizadas (`npm test`, y `npm run test:e2e` si toca la interfaz)
- [ ] `npm run lint` limpio
- [ ] Entradas validadas con zod, SQL parametrizado, datos dinámicos escapados en la interfaz
- [ ] Si cambia el esquema: nueva migración `NNN_*.sql` (no se edita una ya publicada)
- [ ] Si añade pantallas: añadidas al chequeo de accesibilidad E2E
- [ ] Documentación y `CHANGELOG.md` (sección *Unreleased*) actualizados

## Seguridad
<!-- ¿Toca autenticación, sesiones, permisos, MCP, cabeceras o secretos? Explica el impacto y las pruebas negativas añadidas. Si no, escribe «no aplica». -->

## Capturas / notas para quien revisa
