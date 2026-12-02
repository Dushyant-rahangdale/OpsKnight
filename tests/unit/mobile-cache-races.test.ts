// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  MOBILE_CACHE_PREFIX,
  readCache,
  writeCache,
  purgeMobileCacheStorage,
} from '@/lib/mobile-cache';
import { removeMobileCacheEntry } from '@/lib/mobile-cache-status';
import { MOBILE_PRINCIPAL_MARKER_ID, principalStorageSegment } from '@/lib/mobile-principal';

const principal = { principalId: 'user-a', authGeneration: '1' };

type FakeRequest = {
  result?: unknown;
  error?: DOMException;
  onsuccess?: (event?: unknown) => void;
  onerror?: (event: { preventDefault: () => void }) => void;
  onupgradeneeded?: () => void;
};

/** Just enough IndexedDB for the key store: one object store, async requests, add/put/get. */
function installFakeIndexedDb(
  beforeAdd?: (data: Map<string, unknown>, id: string) => Promise<void> | void
) {
  const data = new Map<string, unknown>();
  const request = (run: () => Promise<unknown> | unknown): FakeRequest => {
    const req: FakeRequest = {};
    setTimeout(async () => {
      try {
        req.result = await run();
        req.onsuccess?.();
      } catch (error) {
        req.error = error as DOMException;
        req.onerror?.({ preventDefault: () => undefined });
      }
    });
    return req;
  };
  const store = {
    get: (id: string) => request(() => data.get(id)),
    put: (value: unknown, id: string) => request(() => data.set(id, value) && id),
    add: (value: unknown, id: string) =>
      request(async () => {
        await beforeAdd?.(data, id);
        if (data.has(id)) throw new DOMException('Key already exists', 'ConstraintError');
        data.set(id, value);
        return id;
      }),
  };
  const database = {
    objectStoreNames: { contains: () => true },
    createObjectStore: () => store,
    transaction: () => ({ objectStore: () => store }),
    close: () => undefined,
  };
  Object.defineProperty(window, 'indexedDB', {
    configurable: true,
    value: {
      open: () => request(() => database),
      deleteDatabase: () => request(() => data.clear()),
    },
  });
  return data;
}

const generateKey = () =>
  crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);

const storedEntry = (key: string) =>
  localStorage.getItem(`${MOBILE_CACHE_PREFIX}${principalStorageSegment(principal)}:${key}`);

beforeEach(async () => {
  localStorage.clear();
  const marker = document.createElement('div');
  marker.id = MOBILE_PRINCIPAL_MARKER_ID;
  marker.dataset.principalId = principal.principalId;
  marker.dataset.authGeneration = principal.authGeneration;
  document.body.appendChild(marker);
});

afterEach(async () => {
  await purgeMobileCacheStorage();
  document.body.innerHTML = '';
  Reflect.deleteProperty(window, 'indexedDB');
});

describe('mobile cache races', () => {
  it('does not resurrect an entry removed while its write was still encrypting', async () => {
    installFakeIndexedDb();
    const pending = writeCache('incident-create-draft', { title: 'Draft' });
    removeMobileCacheEntry('incident-create-draft');
    await pending;

    expect(storedEntry('incident-create-draft')).toBeNull();
    await writeCache('incident-create-draft', { title: 'Later draft' });
    await expect(readCache('incident-create-draft')).resolves.toEqual({ title: 'Later draft' });
  });

  it('adopts the key another tab stored first instead of overwriting it', async () => {
    const otherTabKey = await generateKey();
    // Another tab stores its key between our read (nothing there) and our write.
    const data = installFakeIndexedDb((store, id) => {
      store.set(id, otherTabKey);
    });

    await writeCache('mobile-incidents', [{ id: 'inc-1' }]);

    const [storedKey] = [...data.values()];
    expect(data.size).toBe(1);
    expect(storedKey).toBe(otherTabKey);
    await expect(readCache('mobile-incidents')).resolves.toEqual([{ id: 'inc-1' }]);
  });

  it('treats blocked localStorage as a cache miss', async () => {
    installFakeIndexedDb();
    const getItem = Storage.prototype.getItem;
    Storage.prototype.getItem = () => {
      throw new DOMException('Access denied', 'SecurityError');
    };
    try {
      await expect(readCache('mobile-incidents')).resolves.toBeNull();
    } finally {
      Storage.prototype.getItem = getItem;
    }
  });
});
