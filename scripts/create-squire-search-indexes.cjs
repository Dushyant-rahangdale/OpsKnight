#!/usr/bin/env node
/**
 * Search indexes for the assistant, built online with CREATE INDEX CONCURRENTLY (which a Prisma migration can't
 * run). The plain indexes are always built. The trigram indexes (incident search by keyword, fuzzy service
 * names) are built only when the pg_trgm extension is installed; an install without it keeps working with
 * plain substring matching. Safe to run at every start.
 *
 *   node scripts/create-squire-search-indexes.cjs
 */
const { createPrismaClient } = require('./lib/db-runtime.cjs');
const { resolveDatabaseUrl } = require('./db-connection-resolver.cjs');

const rawDatabaseUrl = resolveDatabaseUrl({ preferDirect: true });
if (!rawDatabaseUrl) {
  console.error('DATABASE_URL or DIRECT_DATABASE_URL is required to install search indexes.');
  process.exit(1);
}
const databaseUrl = new URL(rawDatabaseUrl);
databaseUrl.searchParams.set('connection_limit', '1');
const prisma = createPrismaClient({ url: databaseUrl.toString() });

// Need no extension. The knowledge embedding pass looks up a stored vector by text and model through this one.
const PLAIN_INDEXES = [
  {
    name: 'idx_knowledge_chunk_content_hash',
    sql: `CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_knowledge_chunk_content_hash" ON "KnowledgeChunk" ("contentHash", "embeddingModel")`,
  },
];

// The first two serve the assistant's name and title matching. The last two are the similar-incident and
// knowledge-search indexes that migrations create only when pg_trgm already existed; building them here (same
// names, IF NOT EXISTS) means installing the extension later still switches those features to trigram matching.
const INDEXES = [
  {
    name: 'idx_incident_fingerprint_trgm_gist',
    sql: `CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_incident_fingerprint_trgm_gist" ON "IncidentFingerprint" USING GIST ("template" gist_trgm_ops)`,
  },
  {
    name: 'idx_knowledge_chunk_trgm',
    sql: `CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_knowledge_chunk_trgm" ON "KnowledgeChunk" USING GIN ("text" gin_trgm_ops)`,
  },
  {
    name: 'idx_incident_title_trgm',
    sql: `CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_incident_title_trgm" ON "Incident" USING gin (lower("title") gin_trgm_ops)`,
  },
  {
    name: 'idx_service_name_trgm',
    sql: `CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_service_name_trgm" ON "Service" USING gin (lower("name") gin_trgm_ops)`,
  },
];

const isInstalled = async () => {
  const [{ installed }] = await prisma.$queryRawUnsafe(
    `SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm') AS installed`
  );
  return installed;
};

/**
 * Tries to install pg_trgm, which ships with PostgreSQL. It needs the right to create extensions (the database
 * owner on most managed services, or a superuser); without it this logs how to do it by hand and carries on,
 * because search and similar-incident matching work without it (full-text search and substring matching).
 */
async function ensureTrigram() {
  if (await isInstalled()) return true;
  try {
    await prisma.$executeRawUnsafe(`CREATE EXTENSION IF NOT EXISTS pg_trgm`);
  } catch (error) {
    console.log(
      `ℹ️  pg_trgm is not installed and could not be installed automatically (${error.message.split('\n')[0]}). ` +
        'Search keeps working without it. To get better matching, ask a database administrator to run: CREATE EXTENSION IF NOT EXISTS pg_trgm;'
    );
    return false;
  }
  console.log('✅ Installed the pg_trgm extension.');
  return true;
}

async function main() {
  const trigram = await ensureTrigram();
  const indexes = [...PLAIN_INDEXES, ...(trigram ? INDEXES : [])];
  const invalid = await prisma.$queryRawUnsafe(`
    SELECT c.relname AS name FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
    WHERE NOT i.indisvalid AND c.relname = ANY(ARRAY[${indexes.map(index => `'${index.name}'`).join(',')}])`);
  for (const row of invalid) {
    console.warn(`⚠️  Dropping invalid index ${row.name} from an interrupted build`);
    await prisma.$executeRawUnsafe(`DROP INDEX CONCURRENTLY IF EXISTS "${row.name}"`);
  }
  await prisma.$executeRawUnsafe(`SET lock_timeout = '5s'`);
  for (const index of indexes) await prisma.$executeRawUnsafe(index.sql);
  console.log(
    trigram
      ? '✅ Assistant search indexes are ready.'
      : '✅ Assistant search indexes are ready (no trigram).'
  );
}

main()
  .catch(error => {
    console.error('Assistant search index installation failed.', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
