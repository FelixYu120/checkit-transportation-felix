// Report images stay in memory, never persistent browser storage. The clock and
// generation also prevent a render started before logout from repopulating it.
export function createReportImageCache({ now = Date.now, maxAge = 3600000, limit = 48 } = {}) {
  const images = new Map();
  let generation = 0;
  return {
    generation: () => generation,
    clear() { generation += 1; images.clear(); },
    read(key) {
      const entry = images.get(key);
      if (!entry || now() - entry.at >= maxAge || now() < entry.at) { images.delete(key); return ''; }
      return entry.src;
    },
    write(key, src, expectedGeneration) {
      if (expectedGeneration !== generation) return false;
      images.delete(key); images.set(key, { src, at: now() });
      while (images.size > limit) images.delete(images.keys().next().value);
      return true;
    },
    retain(userId, reportIds) {
      const allowed = new Set(reportIds.map(String));
      for (const key of images.keys()) {
        const [owner, reportId] = key.split(':');
        if (owner !== userId || !allowed.has(reportId)) images.delete(key);
      }
    },
  };
}

const cache = createReportImageCache();
export const getReportImageCacheGeneration = cache.generation;
export const readCachedReportThumbnail = async key => cache.read(key);
export const cacheReportThumbnail = async (key, src, generation) => cache.write(key, src, generation);
export const retainReportThumbnails = (userId, reportIds) => cache.retain(userId, reportIds);
const resetListeners = new Set();
export const onReportImageCacheClear = listener => { resetListeners.add(listener); return () => resetListeners.delete(listener); };

export function purgeLegacyReportImages(factory = globalThis.indexedDB) {
  if (!factory) return Promise.resolve();
  return new Promise(resolve => {
    const timer = setTimeout(resolve, 500);
    const settled = () => { clearTimeout(timer); resolve(); };
    try {
      // Clear the existing store even if an older tab keeps its DB open and
      // would block deleteDatabase. New code never reads or writes this DB.
      const request = factory.open('checkit-report-images');
      request.onerror = request.onblocked = settled;
      request.onsuccess = () => {
        const db = request.result;
        const finish = () => { db.close(); try { factory.deleteDatabase('checkit-report-images'); } catch { /* storage unavailable */ } settled(); };
        try {
          if (!db.objectStoreNames.contains('images')) { finish(); return; }
          const transaction = db.transaction('images', 'readwrite');
          transaction.objectStore('images').clear();
          transaction.oncomplete = transaction.onerror = transaction.onabort = finish;
        } catch { finish(); }
      };
    } catch { settled(); }
  });
}

export function clearReportImageCache() {
  cache.clear();
  for (const reset of resetListeners) { try { reset(); } catch { /* Other caches still clear. */ } }
  return purgeLegacyReportImages();
}

void purgeLegacyReportImages();
