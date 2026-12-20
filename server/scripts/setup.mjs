// Idempotent Appwrite provisioning + deploy for 2nd Brain.
//
//   cd server && npm run build && npm run setup
//
// Needs server/.env with:
//   APPWRITE_ENDPOINT=https://<region>.cloud.appwrite.io/v1
//   APPWRITE_PROJECT_ID=<project id>
//   APPWRITE_API_KEY=<key with databases/tables/columns/indexes/rows/functions/rules scopes>
// Optional:
//   BRAIN_CONNECTOR_URL=https://<function domain>   (if it can't be discovered automatically)
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client, Functions, Permission, Proxy, Query, Role, Storage, TablesDB } from 'node-appwrite';
import { InputFile } from 'node-appwrite/file';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const envFile = join(root, '.env');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
const { APPWRITE_ENDPOINT: endpoint, APPWRITE_PROJECT_ID: projectId, APPWRITE_API_KEY: apiKey } = process.env;
if (!endpoint || !projectId || !apiKey) {
  console.error('Missing APPWRITE_ENDPOINT / APPWRITE_PROJECT_ID / APPWRITE_API_KEY (put them in server/.env).');
  process.exit(1);
}

const client = new Client().setEndpoint(endpoint).setProject(projectId).setKey(apiKey);
const db = new TablesDB(client);
const fns = new Functions(client);
const proxy = new Proxy(client);
const storage = new Storage(client);

const DB = 'brain';
const FN = 'second-brain-mcp';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const step = (s) => console.log(`\n▸ ${s}`);

async function ensure(label, fn) {
  try {
    await fn();
    console.log(`  + ${label}`);
  } catch (e) {
    if (e?.code === 409) console.log(`  = ${label} (exists)`);
    else throw new Error(`${label}: ${e?.message ?? e}`);
  }
}

const tables = {
  memories: {
    name: 'Memories',
    columns: [
      ['varchar', { key: 'title', size: 512, required: true }],
      ['longtext', { key: 'content', required: true }],
      ['varchar', { key: 'kind', size: 32, required: false }],
      ['varchar', { key: 'tags', size: 64, required: false, array: true }],
      ['varchar', { key: 'project', size: 128, required: false }],
      ['varchar', { key: 'source', size: 64, required: false }],
      ['varchar', { key: 'sourceUrl', size: 2048, required: false }],
      ['boolean', { key: 'pinned', required: false, xdefault: false }],
      ['varchar', { key: 'userId', size: 64, required: true }],
      ['varchar', { key: 'attachments', size: 64, required: false, array: true }],
    ],
    indexes: [{ key: 'idx_user', type: 'key', columns: ['userId'] }],
  },
  tokens: {
    name: 'Claude connection tokens',
    columns: [
      ['varchar', { key: 'label', size: 64, required: true }],
      ['varchar', { key: 'tokenHash', size: 64, required: true }],
      ['varchar', { key: 'prefix', size: 16, required: false }],
      ['datetime', { key: 'lastUsedAt', required: false }],
      ['varchar', { key: 'userId', size: 64, required: true }],
    ],
    indexes: [
      { key: 'idx_hash', type: 'unique', columns: ['tokenHash'] },
      { key: 'idx_user', type: 'key', columns: ['userId'] },
    ],
  },
};

const createColumn = {
  varchar: (p) => db.createVarcharColumn(p),
  longtext: (p) => db.createLongtextColumn(p),
  boolean: (p) => db.createBooleanColumn(p),
  datetime: (p) => db.createDatetimeColumn(p),
};

step('Database & tables');
const dbExists = await db.get({ databaseId: DB }).then(() => true, (e) => (e?.code === 404 ? false : Promise.reject(e)));
if (dbExists) console.log(`  = database ${DB} (exists)`);
else await ensure(`database ${DB}`, () => db.create({ databaseId: DB, name: '2nd Brain' }));
for (const [tableId, t] of Object.entries(tables)) {
  // Any signed-in user may create rows; read/update/delete come from per-row permissions.
  await ensure(`table ${tableId}`, () =>
    db.createTable({ databaseId: DB, tableId, name: t.name, permissions: [Permission.create(Role.users())], rowSecurity: true }),
  );
  await db.updateTable({ databaseId: DB, tableId, name: t.name, permissions: [Permission.create(Role.users())], rowSecurity: true });
  for (const [type, col] of t.columns) {
    await ensure(`  column ${tableId}.${col.key}`, () => createColumn[type]({ databaseId: DB, tableId, ...col }));
  }
}

step('Waiting for columns');
for (const tableId of Object.keys(tables)) {
  for (let i = 0; i < 60; i++) {
    const { columns } = await db.listColumns({ databaseId: DB, tableId });
    const pending = columns.filter((c) => c.status !== 'available');
    if (pending.some((c) => c.status === 'failed')) throw new Error(`Column failed in ${tableId}: ${JSON.stringify(pending)}`);
    if (!pending.length) break;
    await sleep(1500);
  }
}
for (const [tableId, t] of Object.entries(tables)) {
  for (const idx of t.indexes) {
    await ensure(`index ${tableId}.${idx.key}`, () => db.createIndex({ databaseId: DB, tableId, ...idx }));
  }
}

step('Attachments bucket');
// Signed-in users may upload; each file carries per-user read/update/delete permissions.
const bucketParams = {
  bucketId: 'attachments',
  name: 'Memory attachments',
  permissions: [Permission.create(Role.users())],
  fileSecurity: true,
  maximumFileSize: 30_000_000,
  encryption: true,
  antivirus: true,
};
try {
  await storage.createBucket(bucketParams);
  console.log('  + bucket attachments');
} catch (e) {
  if (e?.code !== 409) throw e;
  await storage.updateBucket(bucketParams);
  console.log('  = bucket attachments (updated)');
}

step('Function');
const fnParams = {
  functionId: FN,
  name: '2nd Brain MCP connector',
  runtime: 'node-22',
  execute: [Role.any()], // public endpoint; every request is authenticated by a personal 2nd Brain token
  entrypoint: 'index.js',
  commands: '',
  scopes: ['rows.read', 'rows.write', 'files.read', 'files.write'],
  timeout: 30,
  logging: true,
};
try {
  await fns.create(fnParams);
  console.log('  + function');
} catch (e) {
  if (e?.code !== 409) throw e;
  const { functionId, ...rest } = fnParams;
  await fns.update({ functionId, ...rest });
  console.log('  = function (updated)');
}
await ensure('variable BRAIN_ENDPOINT', () =>
  fns.createVariable({ functionId: FN, variableId: 'brain_endpoint', key: 'BRAIN_ENDPOINT', value: endpoint, secret: false }),
);

step('Deploying function code');
const tarball = join(root, 'dist', 'function.tar.gz');
if (!existsSync(tarball)) throw new Error('Run `npm run build` first.');
const dep = await fns.createDeployment({
  functionId: FN,
  code: InputFile.fromPath(tarball, 'function.tar.gz'),
  activate: true,
  entrypoint: 'index.js',
  commands: '',
});
let status = dep.status;
for (let i = 0; i < 120 && !['ready', 'failed', 'canceled'].includes(status); i++) {
  await sleep(2000);
  status = (await fns.getDeployment({ functionId: FN, deploymentId: dep.$id })).status;
  process.stdout.write(`\r  deployment ${dep.$id}: ${status}        `);
}
console.log();
if (status !== 'ready') {
  const d = await fns.getDeployment({ functionId: FN, deploymentId: dep.$id });
  throw new Error(`Deployment ${status}:\n${d.buildLogs}`);
}

step('Connector domain');
let base = process.env.BRAIN_CONNECTOR_URL;
if (!base) {
  try {
    const { rules } = await proxy.listRules({ queries: [Query.equal('deploymentResourceId', FN)] });
    const rule = rules.find((r) => r.domain) ?? null;
    if (rule) base = `https://${rule.domain}`;
  } catch (e) {
    console.log(`  could not list domains (${e?.message}); add rules.read to the key or set BRAIN_CONNECTOR_URL`);
  }
}
if (base) {
  base = base.replace(/\/+$/, '');
  console.log(`  ${base}`);
  for (let i = 0; i < 10; i++) {
    try {
      const r = await fetch(`${base}/health`);
      console.log(`  health: ${r.status} ${await r.text()}`);
      if (r.ok) break;
    } catch (e) {
      console.log(`  health: ${e.message}`);
    }
    await sleep(3000);
  }
} else {
  console.log('  ⚠ No domain found. Open the function in the Appwrite console → Domains, copy it, set BRAIN_CONNECTOR_URL in server/.env, and re-run.');
}

step('App configuration');
const config = { endpoint, projectId, databaseId: DB, connectorUrl: base ?? '' };
const appConfigPath = join(root, '..', 'apple', 'AppwriteConfig.json');
const winConfigPath = join(root, '..', 'windows', 'config.json');
for (const p of [appConfigPath, winConfigPath]) {
  writeFileSync(p, JSON.stringify(config, null, 2) + '\n');
  console.log(`  wrote ${p}`);
}
console.log('\nDone.');
