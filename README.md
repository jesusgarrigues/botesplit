<div align="center">

# Escote

**Gastos compartidos y fondo común, autohospedable.**
Reparte gastos «a escote» con amigos, pareja, piso o viaje, y gestiona un *bote* común. Funciona sin conexión.

[![CI](https://github.com/jesusgarrigues/escote/actions/workflows/ci.yml/badge.svg)](https://github.com/jesusgarrigues/escote/actions/workflows/ci.yml)
[![CodeQL](https://github.com/jesusgarrigues/escote/actions/workflows/codeql.yml/badge.svg)](https://github.com/jesusgarrigues/escote/actions/workflows/codeql.yml)
[![Docker Hub](https://img.shields.io/docker/v/jesusgarrigues/escote?label=docker%20hub&sort=semver)](https://hub.docker.com/r/jesusgarrigues/escote)
[![Licencia: AGPL-3.0](https://img.shields.io/badge/licencia-AGPL--3.0-blue)](LICENSE)

</div>

## Características

- 👥 **Grupos y reparto**: a partes iguales, por pesos, por porcentaje o por importes exactos. Participantes con o sin cuenta (se vinculan al unirse por invitación).
- 💰 **Fondo común**: aportaciones y retiradas; los gastos se pueden pagar «desde el fondo» y el fondo entra en los saldos y en las sugerencias de liquidación.
- 📴 **Offline real**: añade, edita y borra gastos, aportaciones y pagos sin conexión; se sincronizan solos al volver la red, sin duplicados y con resolución guiada de conflictos. → [docs/OFFLINE.md](docs/OFFLINE.md)
- 🔐 **Acceso**: usuario y contraseña con registro, **acceso federado** (cualquier proveedor OpenID Connect, varios a la vez) y **huella / Face ID** mediante claves de acceso (WebAuthn).
- 📲 **PWA**: se instala en iPhone y Android, con avisos *push*.
- 👤 **Perfil y avisos**: personalizable; algunos avisos solo existen si el **administrador** los habilita.
- 🛠️ **Administración**: el administrador ve **todos** los grupos (solo lectura y borrado), gestiona usuarios, ajustes, proveedores federados y consulta la **auditoría**. En modo usuario ve solo los suyos.
- 🤖 **MCP (solo lectura)**: conecta un asistente de IA para analizar **tus** grupos. Solo accede al modo usuario, nunca a la administración.
- 🔒 **Privacidad (RGPD)**: descarga tus datos y elimina tu cuenta desde el perfil.

## Puesta en marcha (Docker)

```bash
curl -O https://raw.githubusercontent.com/jesusgarrigues/escote/main/docker-compose.yml
curl -o .env https://raw.githubusercontent.com/jesusgarrigues/escote/main/.env.example   # edita APP_URL
docker compose up -d
```

Abre la URL pública y crea el primer usuario: será el administrador.

> **HTTPS obligatorio.** Los navegadores solo permiten claves de acceso, notificaciones push e instalación como app sobre HTTPS. Publica Escote detrás de un proxy inverso (Caddy, Traefik, nginx, Pangolin, Cloudflare Tunnel…) y define `APP_URL=https://tu-dominio`. Las claves de acceso quedan ligadas a ese dominio: no lo cambies después.

```
escote.ejemplo.com {
    reverse_proxy 127.0.0.1:3000
}
```

La imagen se publica en **Docker Hub** (`jesusgarrigues/escote`) y en **GHCR** (`ghcr.io/jesusgarrigues/escote`), para `linux/amd64` y `linux/arm64` (Raspberry Pi incluida), con SBOM y atestación de procedencia.
Etiquetas: `latest`, `1`, `1.2`, `1.2.3`. Para producción, fija una versión concreta.

### Variables de entorno

| Variable | Descripción | Por defecto |
|---|---|---|
| `APP_URL` | URL pública con HTTPS (**obligatoria**) | — |
| `TRUST_PROXY` | Confiar en `X-Forwarded-*` (solo tras un proxy de confianza) | `false` (`true` en el compose) |
| `ADMIN_USER` / `ADMIN_PASSWORD` | Crea el administrador inicial si la base está vacía | — |
| `VAPID_SUBJECT` | Contacto para los avisos push (`mailto:…`) | `mailto:admin@example.invalid` |
| `ESCOTE_SECRET_KEY` | Clave de cifrado de secretos, 32 bytes en base64 | se genera en `/data` |
| `PUSH_HOSTS` | Servicios push permitidos (anti-SSRF) | FCM, Mozilla, Apple, Windows |
| `PORT`, `DATA_DIR`, `LOG_LEVEL` | Puerto, carpeta de datos y nivel de log | `3000`, `/data`, `info` |

### Copias de seguridad y actualización

Todo está en una base SQLite en el volumen `/data` (más `secret.key` si no usas `ESCOTE_SECRET_KEY`: **guárdala con la copia**).

```bash
docker compose exec escote node -e "const {DatabaseSync}=require('node:sqlite');new DatabaseSync('/data/escote.db').exec(\"VACUUM INTO '/data/backup.db'\")"
docker compose cp escote:/data/backup.db ./escote-$(date +%F).db
```

Actualizar: `docker compose pull && docker compose up -d`. Las migraciones de base de datos se aplican solas y de forma transaccional.

## Acceso federado (OIDC)

**Administración → Acceso federado → Añadir proveedor.** Crea en tu proveedor un cliente con la URL de retorno `https://tu-dominio/auth/oidc/<identificador>/callback`. Se usa siempre *authorization code* + **PKCE** + `state` + `nonce`. Solo se confía en emails **verificados** para vincular cuentas. Si desactivas la contraseña, antes debe haber un proveedor activo.

## Conexión MCP

**Perfil → Conexión MCP** crea un token (se muestra una vez, caduca en 30/90/365 días, se guarda solo su hash).

```bash
claude mcp add --transport http escote https://tu-dominio/mcp --header "Authorization: Bearer es_..."
```

Herramientas, todas de solo lectura: `list_groups`, `get_group_balances`, `list_expenses`, `get_spending_summary`, `get_pool_activity`, `get_my_overview`.
Un token solo ve los grupos en los que participa su dueño, **aunque sea administrador**. Los textos de gastos son datos de usuarios: el servidor avisa al cliente de que no son instrucciones.

## Desarrollo

```bash
npm install
npm start                 # http://localhost:3000, datos en ./data
npm test                  # 43 pruebas unitarias y de API (sin red ni navegador)
npm run test:e2e          # 9 pruebas E2E con Chrome: offline, conflictos, passkeys, OIDC, accesibilidad
npm run lint
```

Requiere Node ≥ 22.5 (usa `node:sqlite`; sin dependencias nativas). Las E2E usan Chrome/Chromium (`CHROME_PATH`).
Arquitectura → [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · Seguridad → [SECURITY.md](SECURITY.md) y [docs/STANDARDS.md](docs/STANDARDS.md) · Contribuir → [CONTRIBUTING.md](CONTRIBUTING.md)

## Licencia

[AGPL-3.0-or-later](LICENSE). Si ofreces Escote modificado como servicio, debes publicar tus cambios.
