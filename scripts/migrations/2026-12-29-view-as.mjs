// Directus: what "view as" needs (src/lib/viewAs.ts).
// - platform_members.can_view_as: who may look at the platform as another
//   member. Works only for the team and moderators.
// - platform_view_log: who looked as whom, and when.
// Run ONCE, before deploying the site code (without it nobody can view as;
// everything else keeps working):
//   cd ~/astro-projects/zrt && node scripts/migrations/2026-12-29-view-as.mjs
// Safe to re-run: existing fields/relations are skipped.
import { readFileSync } from 'node:fs';

const env = Object.fromEntries(
  readFileSync('.env', 'utf8').split('\n')
    .map((l) => l.match(/^\s*([A-Z_]+)\s*=\s*"?(.*?)"?\s*$/))
    .filter(Boolean).map((m) => [m[1], m[2]])
);

async function api(method, path, body) {
  const res = await fetch(`${env.DIRECTUS_URL}${path}`, {
    method,
    headers: { Authorization: `Bearer ${env.DIRECTUS_TOKEN}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}
async function field(collection, def) {
  const exists = await api('GET', `/fields/${collection}/${def.field}`).then(() => true, () => false);
  if (exists) return console.log(`= ${collection}.${def.field} exists`);
  await api('POST', `/fields/${collection}`, def);
  console.log(`+ ${collection}.${def.field}`);
}
async function relation(collection, fieldName, related, onDelete) {
  const exists = await api('GET', `/relations/${collection}/${fieldName}`).then((r) => !!r?.data, () => false);
  if (exists) return console.log(`= relation ${collection}.${fieldName} exists`);
  await api('POST', '/relations', { collection, field: fieldName, related_collection: related, schema: { on_delete: onDelete } });
  console.log(`+ relation ${collection}.${fieldName} → ${related}`);
}

await field('platform_members', {
  field: 'can_view_as', type: 'boolean', schema: { default_value: false, is_nullable: false },
  meta: { interface: 'boolean', special: ['cast-boolean'], width: 'half', note: 'May look at the platform as any member sees it (view only, every visit is recorded). For team members and moderators.' },
});
const LOG = 'platform_view_log';
if (await api('GET', `/collections/${LOG}`).then(() => true, () => false)) console.log(`= ${LOG} exists`);
else {
  await api('POST', '/collections', {
    collection: LOG, schema: {},
    meta: { icon: 'visibility', note: 'Who looked at the platform as which member, and when. Written by the site.' },
    fields: [{ field: 'id', type: 'integer', schema: { is_primary_key: true, has_auto_increment: true }, meta: { hidden: true, readonly: true } }],
  });
  console.log(`+ ${LOG}`);
}
for (const f of ['viewer', 'member']) {
  await field(LOG, { field: f, type: 'integer', schema: { is_nullable: true }, meta: { interface: 'select-dropdown-m2o', special: ['m2o'], readonly: true, width: 'half', options: { template: '{{full_name}}' }, display: 'related-values', display_options: { template: '{{full_name}}' } } });
  await relation(LOG, f, 'platform_members', 'SET NULL');
}
await field(LOG, { field: 'started_at', type: 'timestamp', schema: { is_nullable: true }, meta: { interface: 'datetime', display: 'datetime', readonly: true, width: 'half' } });
