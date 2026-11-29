import prisma from '@/lib/prisma';
import { getRealtimeChangeGeneration } from '@/lib/realtime-change-control-plane';

/**
 * Stale-while-revalidate cache: fresh for 30s, served stale for up to 5 min while one refresh
 * runs, and invalidated early when incident data changes (realtime change generation).
 * Concurrent identical requests in a process share one query.
 *
 * Two layers: process memory, then one shared row per key in PostgreSQL, so every replica serves
 * what any replica computed instead of each recomputing it. The shared row is trusted only while
 * the change generation still matches; any database error there falls back to computing. Keys
 * hold the actor scope and filters, never secrets.
 */

const FRESH_TTL_MS = 30_000;
const STALE_TTL_MS = 5 * 60_000;
const MAX_ENTRIES = 500;

type Entry = {
  value: unknown;
  generation: string | null;
  /** When the value was computed (ms epoch). */
  computedAt: number;
  freshUntil: number;
  staleUntil: number;
};

const cache = new Map<string, Entry>();
const inFlight = new Map<string, Promise<Entry>>();

function prune(now: number) {
  for (const [key, entry] of cache) if (entry.staleUntil <= now) cache.delete(key);
  while (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value as string);
}

/** JSON that keeps Date and bigint values, which section data contains. */
function encode(value: unknown): string {
  return JSON.stringify(value, function (this: Record<string, unknown>, field, item) {
    const original = Reflect.get(this, field);
    if (original instanceof Date) return { $date: original.toISOString() };
    if (typeof item === 'bigint') return { $bigint: item.toString() };
    return item;
  });
}

function decode(text: string): unknown {
  return JSON.parse(text, (_field, item) => {
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      const keys = Object.keys(item);
      if (keys.length === 1 && keys[0] === '$date') return new Date(item.$date);
      if (keys.length === 1 && keys[0] === '$bigint') return BigInt(item.$bigint);
    }
    return item;
  });
}

function remember(key: string, entry: Entry): Entry {
  cache.delete(key);
  cache.set(key, entry);
  return entry;
}

async function readShared(key: string, generation: string, now: number): Promise<Entry | null> {
  try {
    const row = await prisma.analyticsCacheEntry.findUnique({ where: { key } });
    if (!row || row.generation !== generation || row.staleUntil.getTime() <= now) return null;
    const computedAt = row.computedAt.getTime();
    return {
      value: decode(JSON.stringify(row.value)),
      generation,
      computedAt,
      freshUntil: computedAt + FRESH_TTL_MS,
      staleUntil: row.staleUntil.getTime(),
    };
  } catch {
    return null;
  }
}

async function writeShared(key: string, entry: Entry): Promise<void> {
  if (!entry.generation) return;
  const data = {
    value: JSON.parse(encode(entry.value)),
    generation: entry.generation,
    computedAt: new Date(entry.computedAt),
    staleUntil: new Date(entry.staleUntil),
  };
  try {
    await prisma.analyticsCacheEntry.upsert({
      where: { key },
      create: { key, ...data },
      update: data,
    });
  } catch {
    // Sharing is an optimisation: this replica still serves its own copy.
  }
}

function refresh(key: string, compute: () => Promise<unknown>): Promise<Entry> {
  const existing = inFlight.get(key);
  if (existing) return existing;
  const request = Promise.all([compute(), getRealtimeChangeGeneration().catch(() => null)])
    .then(async ([value, generation]) => {
      const now = Date.now();
      const entry = remember(key, {
        value,
        generation,
        computedAt: now,
        freshUntil: now + FRESH_TTL_MS,
        staleUntil: now + STALE_TTL_MS,
      });
      await writeShared(key, entry);
      return entry;
    })
    .finally(() => inFlight.delete(key));
  inFlight.set(key, request);
  return request;
}

/** Another replica's result, if it is still valid for this generation; else compute. */
async function loadOrCompute(key: string, compute: () => Promise<unknown>): Promise<Entry> {
  const now = Date.now();
  const generation = await getRealtimeChangeGeneration().catch(() => null);
  const shared = generation ? await readShared(key, generation, now) : null;
  if (!shared) return refresh(key, compute);
  remember(key, shared);
  if (shared.freshUntil <= now) void refresh(key, compute).catch(() => undefined);
  return shared;
}

export type Cached<T> = { value: T; asOf: Date };

/** Like `cached`, plus when the returned value was computed. */
export async function cachedWithTime<T>(
  key: string,
  compute: () => Promise<T>
): Promise<Cached<T>> {
  const now = Date.now();
  prune(now);
  let entry = cache.get(key);
  if (entry) {
    const generation = await getRealtimeChangeGeneration().catch(() => null);
    // Fail closed: if we can't prove the data is unchanged (signal unavailable now or
    // when cached), recompute. Assignee/watcher/team changes alter what an actor may see.
    const changed = !generation || !entry.generation || generation !== entry.generation;
    if (changed || entry.staleUntil <= now) entry = undefined;
    else if (entry.freshUntil <= now) void refresh(key, compute).catch(() => undefined);
  }
  entry ??= await loadOrCompute(key, compute);
  return { value: entry.value as T, asOf: new Date(entry.computedAt) };
}

export async function cached<T>(key: string, compute: () => Promise<T>): Promise<T> {
  return (await cachedWithTime(key, compute)).value;
}

/**
 * Drops every entry whose key contains `fragment`; the next read recomputes. The shared rows of
 * those keys go too, so no replica serves them afterwards.
 */
export async function invalidateCached(fragment: string): Promise<number> {
  const dropped: string[] = [];
  for (const key of cache.keys()) {
    if (key.includes(fragment)) {
      cache.delete(key);
      dropped.push(key);
    }
  }
  // Other replicas may hold keys this one never saw: match the shared rows by fragment too.
  // Await deletion of shared rows and advance the change generation so all replicas drop stale memory.
  try {
    if (prisma?.analyticsCacheEntry) {
      await prisma.analyticsCacheEntry.deleteMany({ where: { key: { contains: fragment } } });
    }
    if (prisma?.realtimeChange) {
      await prisma.realtimeChange.create({ data: {} });
    }
  } catch {
    // Sharing is an optimisation: if database invalidation fails, local cache is still dropped.
  }
  return dropped.length;
}

/** Removes shared rows nobody can serve any more (past their stale limit). */
export async function purgeExpiredAnalyticsCache(now: Date = new Date()): Promise<number> {
  const { count } = await prisma.analyticsCacheEntry.deleteMany({
    where: { staleUntil: { lte: now } },
  });
  return count;
}

export function resetAnalyticsCacheForTests() {
  cache.clear();
  inFlight.clear();
}
