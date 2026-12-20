# Política de seguridad

## Cómo informar de una vulnerabilidad

**No abras una incidencia pública.** Usa el aviso privado de GitHub:
**[Security → Report a vulnerability](https://github.com/jesusgarrigues/escote/security/advisories/new)**.

Incluye versión, pasos para reproducirlo e impacto. Te responderemos en **5 días laborables**, y trabajaremos en una corrección coordinada (objetivo: parche en 30 días para severidad alta/crítica). Se reconocerá tu aportación salvo que prefieras anonimato.

## Versiones con soporte

Solo la última versión menor publicada recibe correcciones de seguridad.

## Alcance

Dentro: la aplicación y la imagen Docker oficial. Fuera: tu proxy inverso, tu proveedor OIDC, ataques que requieran acceso físico o administrador del servidor, DoS por volumen.

## Qué hace Escote para ser seguro

Resumen (detalle y correspondencia con OWASP ASVS en [docs/STANDARDS.md](docs/STANDARDS.md)):

- Contraseñas con scrypt (parámetros OWASP), política NIST 800-63B, sin enumeración de usuarios, límites de intentos.
- Sesiones con cookie `HttpOnly`/`SameSite`/`Secure` (`__Host-`), caducidad absoluta e inactiva, revocación y cierre al cambiar contraseña.
- Claves de acceso (WebAuthn) con verificación de usuario obligatoria; OIDC con PKCE, `state` y `nonce`.
- CSP estricta sin scripts en línea, cabeceras de seguridad, defensa CSRF en profundidad, validación de todas las entradas.
- Secretos de proveedores cifrados en reposo (AES-256-GCM); tokens MCP solo como hash, con caducidad y solo lectura.
- Auditoría de eventos de seguridad. Contenedor sin root, sistema de ficheros de solo lectura, sin capacidades.
- CI con CodeQL, `npm audit`, escaneo de la imagen (Trivy), Dependabot, escaneo de secretos y SBOM + atestación de procedencia en cada versión.

## Recomendaciones para quien aloja

HTTPS siempre; `APP_URL` correcto; `TRUST_PROXY=true` solo con proxy de confianza; copia de seguridad cifrada del volumen `/data`; mantener la imagen actualizada; no exponer el puerto 3000 directamente.
