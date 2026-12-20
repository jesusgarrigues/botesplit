// Sincroniza .github/labels.json con el repositorio (requiere `gh` autenticado). Uso: node .github/scripts/sync-labels.mjs OWNER/REPO
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const repo = process.argv[2]; if (!repo) { console.error('Uso: sync-labels.mjs OWNER/REPO'); process.exit(1); }
const gh = (...a) => execFileSync('gh', a, { encoding: 'utf8' });
const wanted = JSON.parse(fs.readFileSync(new URL('../labels.json', import.meta.url), 'utf8'));
const existing = new Set(JSON.parse(gh('api', `repos/${repo}/labels?per_page=100`)).map((l) => l.name));
for (const l of wanted) {
  const args = ['-f', `name=${l.name}`, '-f', `color=${l.color}`, '-f', `description=${l.description}`];
  if (existing.has(l.name)) gh('api', '-X', 'PATCH', `repos/${repo}/labels/${encodeURIComponent(l.name)}`, ...args); else gh('api', `repos/${repo}/labels`, ...args);
  console.log(existing.has(l.name) ? 'actualizada' : 'creada', l.name);
}
