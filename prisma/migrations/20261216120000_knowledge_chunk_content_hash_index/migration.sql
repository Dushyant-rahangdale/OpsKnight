-- Embedding passes reuse a vector already stored for the same text and model; without this the lookup scans
-- every chunk. Built online so knowledge sync is never blocked; kept alone because CONCURRENTLY can't run
-- inside a transaction.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_knowledge_chunk_content_hash"
  ON "KnowledgeChunk" ("contentHash", "embeddingModel");
