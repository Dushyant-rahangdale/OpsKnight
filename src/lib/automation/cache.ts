import { createHash } from 'crypto';
import {
  LIMITS,
  type CompiledSnapshot,
  type CompiledField,
  builtinFields,
  usesIntelligenceFields,
} from './contract';
export type CachedCompiledVersion = CompiledSnapshot & {
  compiled: CompiledSnapshot;
  versionNumber: number;
  fieldsByKey: Map<string, CompiledField | (typeof builtinFields)[number]>;
  /** Precomputed so a version that reads no intelligence field costs nothing extra per event. */
  usesIntelligence: boolean;
};
// Versions are immutable once published, so the number is cached alongside the snapshot.
const versions = new Map<string, CachedCompiledVersion>();
type KeyOrder = (a: string, b: string) => number;
// Code-point order is the same on every Node/ICU build; localeCompare is not.
const codePointOrder: KeyOrder = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const legacyLocaleOrder: KeyOrder = (a, b) => a.localeCompare(b);
function canonical(value: unknown, order: KeyOrder): unknown {
  if (Array.isArray(value)) return value.map(child => canonical(child, order));
  if (value !== null && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => order(a, b))
        .map(([key, child]) => [key, canonical(child, order)])
    );
  return value;
}
const digest = (value: unknown, order: KeyOrder) =>
  createHash('sha256')
    .update(JSON.stringify(canonical(value, order)))
    .digest('hex');
export const checksum = (value: unknown) => digest(value, codePointOrder);
/** Versions published before code-point ordering carry a localeCompare-ordered checksum. */
export const matchesChecksum = (value: unknown, expected: string) =>
  digest(value, codePointOrder) === expected || digest(value, legacyLocaleOrder) === expected;
export function getCachedCompiledVersion(id: string) {
  const cached = versions.get(id);
  if (cached) {
    versions.delete(id);
    versions.set(id, cached);
  }
  return cached;
}
export function loadCompiledVersion(version: {
  id: string;
  compiledSnapshot: unknown;
  checksum: string;
  versionNumber: number;
}): CachedCompiledVersion {
  const cached = versions.get(version.id);
  if (cached) {
    versions.delete(version.id);
    versions.set(version.id, cached);
    return cached;
  }
  if (!matchesChecksum(version.compiledSnapshot, version.checksum))
    throw new Error('VERSION_INVALID');
  const compiled = version.compiledSnapshot as CompiledSnapshot;
  if (
    compiled.schemaVersion !== 1 ||
    !Array.isArray(compiled.fields) ||
    !Array.isArray(compiled.rules)
  )
    throw new Error('VERSION_INVALID');
  const fieldsByKey = new Map<string, CompiledField | (typeof builtinFields)[number]>(
    [...builtinFields, ...compiled.fields].map(field => [field.key, field])
  );
  const entry: CachedCompiledVersion = {
    ...compiled,
    compiled,
    versionNumber: version.versionNumber,
    fieldsByKey,
    usesIntelligence: usesIntelligenceFields(compiled),
  };
  versions.set(version.id, entry);
  if (versions.size > LIMITS.cache) versions.delete(versions.keys().next().value!);
  return entry;
}
