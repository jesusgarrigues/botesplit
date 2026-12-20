# Changelog

Formato [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) · versionado [SemVer](https://semver.org/lang/es/).

## [Unreleased]

## [1.0.0] - 2026-12-20

### Añadido
- Grupos, reparto a partes iguales / pesos / porcentaje / importes exactos, participantes sin cuenta.
- Fondo común (aportaciones, retiradas, gastos pagados desde el fondo) integrado en saldos y liquidación.
- Modo sin conexión: caché de la app y de datos, cola de cambios idempotente, sincronización automática y resolución guiada de conflictos.
- Registro y acceso con contraseña, acceso federado OIDC (PKCE) y claves de acceso WebAuthn (huella / rostro).
- PWA instalable (iPhone y Android) con avisos push; avisos opcionales habilitables por el administrador.
- Zona de administración (todos los grupos, usuarios, ajustes, proveedores, auditoría).
- Servidor MCP de solo lectura limitado al modo usuario.
- Exportación de datos y eliminación de cuenta (RGPD).
- Imagen Docker multi-arquitectura endurecida; CI con CodeQL, Trivy y pruebas E2E.
