import { FactoryState, Job, LogEntry } from '../types';
import { LOCAL_STORAGE_KEY, INITIAL_STATE } from './constants';
import { mergeFactoryStates } from './syncMerge';
import {
  syncStateToCloud,
  fetchStateFromCloud,
  subscribeToCloudSync,
  LOCAL_DEVICE_ID,
  isFirebaseConfigured,
  getFirebaseProjectId,
  testFirestoreConnection,
  getCloudSyncMode,
  setCloudSyncMode,
  isStudioOrDevEnvironment,
  CloudSyncMode
} from './firebaseSync';

const DB_NAME = 'WunderkrafFactoryDB';
const DB_VERSION = 2;
const STORE_NAME = 'factory_state';
const QUEUE_STORE_NAME = 'offline_sync_queue';
const STATE_RECORD_KEY = 'current_state';
const SYNC_META_KEY = 'last_sync_meta';

// BroadcastChannel for instant cross-tab synchronization on the same device
let syncBus: BroadcastChannel | null = null;
try {
  if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
    syncBus = new BroadcastChannel('wunderkraf_sync_bus');
  }
} catch (e) {
  console.warn('[Sync] BroadcastChannel not supported:', e);
}

/**
 * Open or upgrade native browser IndexedDB with both state store and offline write-queue.
 */
function openIndexedDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      return reject(new Error('IndexedDB not supported in this environment'));
    }

    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
      if (!db.objectStoreNames.contains(QUEUE_STORE_NAME)) {
        db.createObjectStore(QUEUE_STORE_NAME, { keyPath: 'id', autoIncrement: true });
      }
    };

    request.onsuccess = () => {
      resolve(request.result);
    };

    request.onerror = () => {
      reject(request.error || new Error('Failed to open IndexedDB'));
    };
  });
}

/**
 * Saves state directly into IndexedDB.
 */
export async function saveToIndexedDB(state: FactoryState): Promise<boolean> {
  try {
    const db = await openIndexedDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const putRequest = store.put(state, STATE_RECORD_KEY);

      putRequest.onsuccess = () => resolve(true);
      putRequest.onerror = () => reject(putRequest.error);
    });
  } catch (err) {
    console.warn('[Storage] IndexedDB save failed, falling back to localStorage:', err);
    return false;
  }
}

/**
 * Loads state directly from IndexedDB.
 */
export async function loadFromIndexedDB(): Promise<FactoryState | null> {
  try {
    const db = await openIndexedDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const getRequest = store.get(STATE_RECORD_KEY);

      getRequest.onsuccess = () => {
        if (getRequest.result && typeof getRequest.result === 'object') {
          resolve(getRequest.result as FactoryState);
        } else {
          resolve(null);
        }
      };
      getRequest.onerror = () => reject(getRequest.error);
    });
  } catch (err) {
    console.warn('[Storage] IndexedDB read failed:', err);
    return null;
  }
}

// -------------------------------------------------------------
// CENTRAL SYNC BRIDGE (100_2026_V1 ARCHITECTURE)
// -------------------------------------------------------------

/**
 * Resolves the active Central Sync Endpoint.
 * Supports custom URLs configured in Admin, environment variables, or local/remote origin.
 */
export function getCentralSyncEndpoint(): string {
  if (typeof window === 'undefined') return '/api/sync/state';

  // 1. Explicit admin override in localStorage
  const userOverride = localStorage.getItem('wunderkraf_central_sync_url');
  if (userOverride && userOverride.trim()) {
    return userOverride.trim();
  }

  // 2. Environment variable injected at build time
  const envUrl = (import.meta as any).env?.VITE_CENTRAL_SYNC_URL;
  if (envUrl && typeof envUrl === 'string' && envUrl.trim()) {
    return envUrl.trim();
  }

  // 3. Same-origin default endpoint
  const origin = window.location.origin || '';
  return `${origin}/api/sync/state`;
}

/**
 * Sets a custom Central Sync Endpoint (for cross-network multi-device factory sync).
 */
export function setCustomSyncEndpoint(url: string): void {
  if (typeof window === 'undefined') return;
  if (!url || !url.trim()) {
    localStorage.removeItem('wunderkraf_central_sync_url');
  } else {
    localStorage.setItem('wunderkraf_central_sync_url', url.trim());
  }
}

/**
 * Enqueues a state update into the offline IndexedDB write-queue.
 */
async function enqueueOfflineSync(state: FactoryState): Promise<void> {
  try {
    const db = await openIndexedDB();
    const tx = db.transaction(QUEUE_STORE_NAME, 'readwrite');
    const store = tx.objectStore(QUEUE_STORE_NAME);
    store.add({
      timestamp: Date.now(),
      state: state
    });
  } catch (e) {
    console.warn('[Sync Bridge] Could not enqueue to offline write-queue:', e);
  }
}

/**
 * Counts un-synced operations currently waiting in the offline queue.
 */
export async function getPendingSyncCount(): Promise<number> {
  try {
    const db = await openIndexedDB();
    return new Promise((resolve) => {
      const tx = db.transaction(QUEUE_STORE_NAME, 'readonly');
      const store = tx.objectStore(QUEUE_STORE_NAME);
      const req = store.count();
      req.onsuccess = () => resolve(req.result || 0);
      req.onerror = () => resolve(0);
    });
  } catch (e) {
    return 0;
  }
}

/**
 * Flushes the offline write-queue to the central shared source.
 * Called automatically when online, periodically, and on save.
 */
let isFlushing = false;
export async function flushOfflineSyncQueue(): Promise<{ success: boolean; mergedState?: FactoryState }> {
  if (isFlushing) return { success: false };
  if (typeof window !== 'undefined' && navigator && navigator.onLine === false) {
    return { success: false };
  }

  isFlushing = true;
  try {
    const db = await openIndexedDB();
    const tx = db.transaction(QUEUE_STORE_NAME, 'readonly');
    const store = tx.objectStore(QUEUE_STORE_NAME);
    const getAllReq = store.getAll();

    const queuedEntries: Array<{ id: number; timestamp: number; state: FactoryState }> = await new Promise((resolve, reject) => {
      getAllReq.onsuccess = () => resolve(getAllReq.result || []);
      getAllReq.onerror = () => reject(getAllReq.error);
    });

    if (!queuedEntries || queuedEntries.length === 0) {
      isFlushing = false;
      return { success: true };
    }

    // Merge all queued states sequentially into the latest payload
    let consolidatedState = queuedEntries[0].state;
    for (let i = 1; i < queuedEntries.length; i++) {
      consolidatedState = mergeFactoryStates(consolidatedState, queuedEntries[i].state);
    }

    // Push to central endpoint
    const endpoint = getCentralSyncEndpoint();
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 6000);

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'x-device-id': LOCAL_DEVICE_ID
      },
      body: JSON.stringify({
        state: consolidatedState,
        deviceId: LOCAL_DEVICE_ID,
        queuedCount: queuedEntries.length,
        clientTimestamp: Date.now()
      }),
      signal: controller.signal
    });
    clearTimeout(timeoutId);

    if (response.ok) {
      const result = await response.json();
      if (result && result.success && result.state) {
        // Clear flushed items from the queue
        const clearTx = db.transaction(QUEUE_STORE_NAME, 'readwrite');
        const clearStore = clearTx.objectStore(QUEUE_STORE_NAME);
        clearStore.clear();

        // Update local IndexedDB and localStorage with latest server-merged state
        await saveToIndexedDB(result.state);
        try {
          localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(result.state));
        } catch (e) {}

        // Record sync metadata
        try {
          localStorage.setItem(SYNC_META_KEY, JSON.stringify({
            lastSyncTime: Date.now(),
            endpoint: endpoint,
            jobCount: result.state.jobs?.length || 0
          }));
        } catch (e) {}

        // Notify other components & tabs
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('wunderkraf-state-synced', { detail: result.state }));
          syncBus?.postMessage({ type: 'STATE_SYNCED', state: result.state });
        }

        isFlushing = false;
        return { success: true, mergedState: result.state };
      }
    }
  } catch (err) {
    console.warn('[Sync Bridge] Background push failed, offline queue preserved:', err);
  } finally {
    isFlushing = false;
  }

  return { success: false };
}

/**
 * Fetches the latest state from the central shared source.
 */
export async function fetchCentralState(): Promise<FactoryState | null> {
  try {
    const endpoint = getCentralSyncEndpoint();
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 4000);

    const response = await fetch(endpoint, {
      method: 'GET',
      headers: { 'Accept': 'application/json' },
      signal: controller.signal
    });
    clearTimeout(timeoutId);

    if (response.ok) {
      const data = await response.json();
      if (data && data.success && data.state && Array.isArray(data.state.jobs)) {
        return data.state as FactoryState;
      }
    }
  } catch (err) {
    console.warn('[Sync Bridge] Central fetch unavailable (device offline or remote server unreachable):', err);
  }
  return null;
}

/**
 * Dual-persistence & Central Sync Bridge:
 * 1. Writes complete state into local IndexedDB.
 * 2. Mirrors to localStorage with auto-pruning.
 * 3. Enqueues to offline write-queue in IndexedDB.
 * 4. Broadcasts to same-device tabs.
 * 5. Asynchronously flushes to central shared endpoint.
 */
/**
 * Self-healing stage reconciliation:
 * Detects jobs where slitting of 8 or 9 layers is 100% completed.
 * Automatically marks them 'Slitting Completed' / 'READY_FOR_CUTTING' with available rolls,
 * and marks their production plans 'Completed' so they cleanly move from Slitting to Cutting.
 */
export function reconcileJobStageTransitions(state: FactoryState): FactoryState {
  if (!state || !state.jobs || !Array.isArray(state.jobs)) return state;

  let hasChanges = false;
  const plans = state.productionPlans || [];

  const updatedJobs = state.jobs.map((job) => {
    const linkedPlan = job.planId ? plans.find(p => p.id === job.planId) : null;
    const targetLayers = linkedPlan?.targetLayers || job.targetLayers || 8;
    const completedReelsCount = (job.reelsList || []).filter(r => (r.rolls || 0) > 0).length;

    // Only treat slitting as 100% done when ALL planned layers have produced rolls, OR stage/status explicitly marked Slitting Completed / READY_FOR_CUTTING
    const isSlitting100PercentDone =
      (completedReelsCount >= targetLayers && targetLayers > 0) ||
      job.stage === 'Slitting Completed' ||
      job.status === 'READY_FOR_CUTTING';

    if (isSlitting100PercentDone) {
      const isPastSlitting = job.stage === 'Cutting' || job.stage === 'Cutting Completed' || job.stage === 'Forming' || job.stage === 'QC' || job.stage === 'Packing' || job.stage === 'Ready for Dispatch' || job.stage === 'Dispatched' || job.stage === 'Completed';
      const isCuttingOrDone = job.status === 'READY_FOR_CUTTING' || job.status === 'CUTTING_IN_PROGRESS' || job.status === 'CUTTING_COMPLETED' || job.status === 'Completed';

      const effectiveRolls = (job.availableRolls !== undefined && job.availableRolls > 0)
        ? job.availableRolls
        : (job.availableRolls === 0 && isCuttingOrDone ? 0 : Math.max(completedReelsCount, targetLayers));

      if (!isPastSlitting && !isCuttingOrDone) {
        hasChanges = true;
        return {
          ...job,
          stage: 'Slitting Completed',
          status: 'READY_FOR_CUTTING',
          availableRolls: effectiveRolls
        };
      } else if (!isPastSlitting && job.availableRolls === undefined) {
        hasChanges = true;
        return {
          ...job,
          availableRolls: effectiveRolls
        };
      }
    }

    return job;
  });

  const updatedPlans = plans.map((plan) => {
    if (plan.status === 'Completed' || plan.status === 'Cancelled' || plan.reopenedManually) return plan;
    const linkedJob = updatedJobs.find(j => j.planId === plan.id || j.id === plan.jobId);
    if (!linkedJob) return plan;

    const targetLayers = plan.targetLayers || linkedJob.targetLayers || 8;
    const completedReelsCount = (linkedJob.reelsList || []).filter(r => (r.rolls || 0) > 0).length;
    const isDone =
      (completedReelsCount >= targetLayers && targetLayers > 0) ||
      linkedJob.stage === 'Slitting Completed' ||
      linkedJob.stage === 'Cutting' ||
      linkedJob.stage === 'Cutting Completed' ||
      linkedJob.stage === 'Forming' ||
      linkedJob.stage === 'QC' ||
      linkedJob.stage === 'Packing' ||
      linkedJob.stage === 'Dispatched' ||
      linkedJob.status === 'READY_FOR_CUTTING' ||
      linkedJob.status === 'CUTTING_IN_PROGRESS' ||
      linkedJob.status === 'CUTTING_COMPLETED' ||
      linkedJob.status === 'Completed';

    if (isDone) {
      hasChanges = true;
      return {
        ...plan,
        status: 'Completed' as const,
        actualLayersUsed: completedReelsCount || targetLayers
      };
    }
    return plan;
  });

  if (!hasChanges) return state;

  return {
    ...state,
    jobs: updatedJobs,
    productionPlans: updatedPlans
  };
}

export async function persistFactoryState(
  nextState: FactoryState,
  _currentState?: FactoryState
): Promise<{
  success: boolean;
  savedToIndexedDB: boolean;
  savedToLocalStorage: boolean;
  mergedState: FactoryState;
}> {
  let savedToIndexedDB = false;
  let savedToLocalStorage = false;

  // Run reconciliation to ensure completed slitting jobs transition smoothly to cutting
  const reconciled = reconcileJobStageTransitions(nextState);

  // Use nextState directly as the authoritative state to persist (do not merge old deleted items back)
  const stateToSave: FactoryState = {
    ...reconciled,
    lastUpdated: reconciled.lastUpdated || new Date().toISOString()
  };

  // 1. Primary IndexedDB write
  try {
    savedToIndexedDB = await saveToIndexedDB(stateToSave);
  } catch (e) {
    console.error('[Storage] Error during IndexedDB persistence:', e);
  }

  // 2. Mirror to localStorage with auto-pruning if quota reached
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(stateToSave));
    savedToLocalStorage = true;
  } catch (localStorageErr: any) {
    console.warn('[Storage] localStorage quota reached. Attempting defensive pruning...', localStorageErr);
    try {
      const trimmedState: FactoryState = {
        ...stateToSave,
        logs: (stateToSave.logs || []).slice(-100)
      };
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(trimmedState));
      savedToLocalStorage = true;
    } catch (innerErr) {
      console.error('[Storage] localStorage mirror completely full. IndexedDB remains primary authority.', innerErr);
    }
  }

  // 3. Fast non-blocking push to Central Sync Bridge endpoint (UI returns immediately with 0ms lag)
  (async () => {
    try {
      const endpoint = getCentralSyncEndpoint();
      const pushRes = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
          'x-device-id': LOCAL_DEVICE_ID
        },
        body: JSON.stringify({
          state: stateToSave,
          deviceId: LOCAL_DEVICE_ID,
          clientTimestamp: Date.now()
        })
      });

      if (pushRes.ok) {
        const result = await pushRes.json();
        if (result && result.success && result.state) {
          await saveToIndexedDB(result.state).catch(() => {});
        }
      } else {
        await enqueueOfflineSync(stateToSave);
      }
    } catch (syncErr) {
      console.warn('[Sync Bridge] Direct HTTP push deferred to offline queue:', syncErr);
      await enqueueOfflineSync(stateToSave);
    }
    // Flush any pending queue items
    flushOfflineSyncQueue().catch(() => {});
  })();

  // 4. Notify all local tabs on same browser immediately
  syncBus?.postMessage({ type: 'STATE_CHANGED', state: stateToSave });

  // 5. Real-time Multi-Device Cloud Sync (Firestore: Works on GitHub Pages worldwide if configured)
  if (isFirebaseConfigured() && getCloudSyncMode() === 'auto') {
    syncStateToCloud(stateToSave, false).catch((err) => {
      console.warn('[FirebaseSync] Background cloud sync deferred:', err);
    });
  }

  return {
    success: savedToIndexedDB || savedToLocalStorage,
    savedToIndexedDB,
    savedToLocalStorage,
    mergedState: stateToSave
  };
}

/**
 * Initialize factory state on startup:
 * 1. Loads local cached state from IndexedDB (or localStorage fallback).
 * 2. Unconditionally checks Central Sync Bridge HTTP endpoint to converge with latest factory data.
 * 3. Checks Firestore Cloud if configured.
 * 4. Falls back gracefully to local state or default state if offline.
 */
export async function initializeFactoryState(): Promise<FactoryState> {
  const syncMode = getCloudSyncMode();

  // Step 1: Load baseline state from local IndexedDB
  let localState: FactoryState | null = null;
  try {
    localState = await loadFromIndexedDB();
  } catch (e) {
    console.warn('[Storage] IndexedDB load failed, trying localStorage', e);
  }

  if (!localState) {
    try {
      const saved = localStorage.getItem(LOCAL_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && parsed.jobs && Array.isArray(parsed.jobs)) {
          localState = parsed;
        }
      }
    } catch (e) {
      console.warn('[Storage] localStorage parse failed', e);
    }
  }

  // Step 2: Unconditionally fetch Central Sync Bridge HTTP endpoint (Primary multi-device server)
  try {
    const centralState = await fetchCentralState();
    if (centralState && Array.isArray(centralState.jobs)) {
      console.info('[Sync Bridge] Central factory state loaded successfully. Converging with local device...');
      const merged = reconcileJobStageTransitions(mergeFactoryStates(centralState, localState || INITIAL_STATE));
      merged.glueBrands = ['Pidilite FS35'];

      // Save converged authoritative state to local storage
      await saveToIndexedDB(merged).catch(() => {});
      try {
        localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(merged));
      } catch (e) {}

      // Flush any pending offline queue items
      flushOfflineSyncQueue().catch(() => {});

      return merged;
    }
  } catch (syncErr) {
    console.warn('[Sync Bridge] Central sync failed on boot. Using local cached state:', syncErr);
  }

  // Step 3: Attempt to pull latest shared state from Firestore Cloud if configured
  if (isFirebaseConfigured() && syncMode === 'auto') {
    try {
      const cloudState = await fetchStateFromCloud();
      if (cloudState && Array.isArray(cloudState.jobs)) {
        console.info('[FirebaseSync] Authoritative cloud state received. Converging with local state...');
        const merged = reconcileJobStageTransitions(mergeFactoryStates(cloudState, localState || INITIAL_STATE));
        merged.glueBrands = ['Pidilite FS35'];
        await saveToIndexedDB(merged);
        try {
          localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(merged));
        } catch (e) {}
        syncStateToCloud(merged, true).catch(() => {});
        flushOfflineSyncQueue().catch(() => {});
        return merged;
      }
    } catch (cloudErr) {
      console.warn('[FirebaseSync] Cloud fetch on startup deferred:', cloudErr);
    }
  }

  // Step 4: Fallback to local state or INITIAL_STATE if offline
  if (localState && localState.jobs && Array.isArray(localState.jobs)) {
    console.info('[Storage] Initialized with local offline state.');
    localState.glueBrands = ['Pidilite FS35'];
    return reconcileJobStageTransitions(localState);
  }

  console.info('[Storage] Initializing fresh default state.');
  const defaultSt = reconcileJobStageTransitions({ ...INITIAL_STATE, glueBrands: ['Pidilite FS35'] });
  saveToIndexedDB(defaultSt).catch(() => {});
  return defaultSt;
}

/**
 * Explicit manual synchronization with Cloud and Central Sync Bridge.
 * When called explicitly by user, forces cloud push even in Manual Mode.
 */
export async function forceSyncWithCentral(currentState: FactoryState): Promise<{
  success: boolean;
  syncedState: FactoryState;
  message: string;
}> {
  let cloudSuccess = false;

  // 1. Flush offline queue first
  await flushOfflineSyncQueue().catch(() => {});

  // 2. Push current local state (authoritative when user explicitly clicks Sync) to Firestore Cloud (force = true)
  if (isFirebaseConfigured()) {
    try {
      const pushed = await syncStateToCloud(currentState, true);
      cloudSuccess = pushed;
    } catch (e) {
      console.warn('[FirebaseSync] Force sync push error:', e);
    }
  }

  // 3. Push to local/custom HTTP endpoint
  try {
    const endpoint = getCentralSyncEndpoint();
    await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: currentState, clientTimestamp: Date.now() })
    }).catch(() => {});
  } catch (err: any) {
    console.warn('[Sync Bridge] HTTP Force sync push error:', err);
  }

  // 4. Persist locally
  await saveToIndexedDB(currentState);
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(currentState));
  } catch (e) {}

  if (cloudSuccess) {
    return {
      success: true,
      syncedState: currentState,
      message: 'Cloud Sync Successful: Studio state pushed to Firestore Cloud! Live devices/GitHub Pages are now updated.'
    };
  }

  return {
    success: true,
    syncedState: currentState,
    message: 'Local state saved and persisted successfully.'
  };
}

/**
 * Explicit User Action: Pull latest state from Firestore Cloud into local state.
 */
export async function pullStateFromCloudExplicit(currentState: FactoryState): Promise<{
  success: boolean;
  pulledState?: FactoryState;
  message: string;
}> {
  if (!isFirebaseConfigured()) {
    return { success: false, message: 'Firebase is not configured.' };
  }
  try {
    const remoteState = await fetchStateFromCloud();
    if (remoteState && Array.isArray(remoteState.jobs)) {
      await saveToIndexedDB(remoteState);
      try {
        localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(remoteState));
      } catch (e) {}
      return {
        success: true,
        pulledState: remoteState,
        message: 'Successfully pulled authoritative live state from Firestore Cloud!'
      };
    }
    return { success: false, message: 'No remote state found in Firestore Cloud.' };
  } catch (err: any) {
    return { success: false, message: `Failed to pull from Cloud: ${err.message}` };
  }
}

/**
 * Subscribes to live cross-device sync events via Server-Sent Events (SSE),
 * fallback periodic polling, tab-focus triggers, Cloud Firestore, and cross-tab BroadcastChannel.
 */
export function subscribeToSyncEvents(onUpdate: (newState: FactoryState) => void): () => void {
  let isCleanedUp = false;
  let lastObservedRevision = 0;
  let lastObservedTimestamp = 0;

  const applyRemoteState = async (remoteState: FactoryState) => {
    if (!remoteState || !Array.isArray(remoteState.jobs)) return;
    try {
      const currentLocal = await loadFromIndexedDB().catch(() => null);
      const reconciled = reconcileJobStageTransitions(
        currentLocal ? mergeFactoryStates(currentLocal, remoteState) : remoteState
      );
      await saveToIndexedDB(reconciled).catch(() => {});
      try {
        localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(reconciled));
      } catch (e) {}
      onUpdate(reconciled);
    } catch {
      onUpdate(remoteState);
    }
  };

  // 1. Cross-tab BroadcastChannel listener
  const handler = (event: MessageEvent) => {
    if (event.data && (event.data.type === 'STATE_SYNCED' || event.data.type === 'STATE_CHANGED')) {
      if (event.data.state && Array.isArray(event.data.state.jobs)) {
        onUpdate(event.data.state);
      }
    }
  };

  // 2. Window CustomEvent listener
  const windowHandler = (event: Event) => {
    const customEv = event as CustomEvent;
    if (customEv.detail && Array.isArray(customEv.detail.jobs)) {
      onUpdate(customEv.detail);
    }
  };

  syncBus?.addEventListener('message', handler);
  if (typeof window !== 'undefined') {
    window.addEventListener('wunderkraf-state-synced', windowHandler);
  }

  // 3. Central Sync Bridge Real-Time SSE Stream Listener (/api/sync/stream)
  let eventSource: EventSource | null = null;
  const connectSSE = () => {
    if (typeof window === 'undefined' || typeof EventSource === 'undefined' || isCleanedUp) return;
    try {
      const endpoint = getCentralSyncEndpoint();
      const streamUrl = endpoint.replace(/\/api\/sync\/state.*$/, '/api/sync/stream');
      eventSource = new EventSource(streamUrl);

      eventSource.addEventListener('state_updated', (e: MessageEvent) => {
        try {
          const parsed = JSON.parse(e.data);
          if (parsed && parsed.state && Array.isArray(parsed.state.jobs)) {
            // Anti-echo filter: if this update originated from this device, skip it (already persisted locally)
            if (parsed.originDeviceId && parsed.originDeviceId === LOCAL_DEVICE_ID) {
              return;
            }
            if (parsed.revision) lastObservedRevision = parsed.revision;
            if (parsed.timestamp) lastObservedTimestamp = parsed.timestamp;
            applyRemoteState(parsed.state);
          }
        } catch (err) {
          console.warn('[Sync Bridge SSE] Parse error:', err);
        }
      });

      eventSource.addEventListener('connected', (e: MessageEvent) => {
        try {
          const parsed = JSON.parse(e.data);
          if (parsed?.revision) lastObservedRevision = parsed.revision;
        } catch {}
      });

      eventSource.onerror = () => {
        eventSource?.close();
        eventSource = null;
        if (!isCleanedUp) {
          setTimeout(connectSSE, 4000);
        }
      };
    } catch (err) {
      console.warn('[Sync Bridge SSE] Connection init error:', err);
    }
  };
  connectSSE();

  // 4. Background Fallback Poller (Only polls if SSE live stream is disconnected)
  const pollTimer = setInterval(async () => {
    if (isCleanedUp) return;
    // When SSE is connected and healthy, real-time push is active; do not spam network with polling
    if (eventSource && eventSource.readyState === EventSource.OPEN) {
      return;
    }
    try {
      const endpoint = getCentralSyncEndpoint();
      const statusUrl = endpoint.replace(/\/api\/sync\/state.*$/, '/api/sync/status');
      const res = await fetch(statusUrl, {
        method: 'GET',
        headers: { Accept: 'application/json' }
      });
      if (res.ok) {
        const info = await res.json();
        const serverRev = info.revision || 0;
        const serverMtime = info.lastModified ? new Date(info.lastModified).getTime() : 0;
        if (serverRev > lastObservedRevision || serverMtime > lastObservedTimestamp) {
          lastObservedRevision = serverRev;
          lastObservedTimestamp = serverMtime;
          const fresh = await fetchCentralState();
          if (fresh && Array.isArray(fresh.jobs)) {
            applyRemoteState(fresh);
          }
        }
      }
    } catch {}
  }, 10000);

  // 5. Browser Tab Focus & Network Online Trigger: Instantly pulls newest data when operator looks at screen
  const onFocusOrOnline = async () => {
    try {
      const fresh = await fetchCentralState();
      if (fresh && Array.isArray(fresh.jobs)) {
        applyRemoteState(fresh);
      }
    } catch {}
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('focus', onFocusOrOnline);
    window.addEventListener('online', onFocusOrOnline);
  }

  // 6. Live Cloud Real-Time Listener (Firestore: For GitHub Pages multi-device sync if configured)
  let unsubscribeCloud: (() => void) | null = null;
  if (isFirebaseConfigured()) {
    try {
      unsubscribeCloud = subscribeToCloudSync((remoteState, fromDeviceId) => {
        if (fromDeviceId !== LOCAL_DEVICE_ID && remoteState && Array.isArray(remoteState.jobs)) {
          console.info('[FirebaseSync] Live update received from remote device:', fromDeviceId);
          loadFromIndexedDB()
            .then((currentLocal) => {
              const merged = mergeFactoryStates(currentLocal || INITIAL_STATE, remoteState);
              saveToIndexedDB(merged).catch(() => {});
              try {
                localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(merged));
              } catch (e) {}
              onUpdate(merged);
            })
            .catch(() => {
              onUpdate(remoteState);
            });
        }
      });
    } catch (err) {
      console.warn('[FirebaseSync] Could not establish live listener:', err);
    }
  }

  return () => {
    isCleanedUp = true;
    clearInterval(pollTimer);
    eventSource?.close();
    eventSource = null;
    syncBus?.removeEventListener('message', handler);
    if (typeof window !== 'undefined') {
      window.removeEventListener('wunderkraf-state-synced', windowHandler);
      window.removeEventListener('focus', onFocusOrOnline);
      window.removeEventListener('online', onFocusOrOnline);
    }
    if (unsubscribeCloud) {
      unsubscribeCloud();
    }
  };
}

// -------------------------------------------------------------
// BACKUP & UTILITY FUNCTIONS
// -------------------------------------------------------------

/**
 * Exports complete factory database backup as a formatted JSON download.
 */
export function exportDatabaseBackup(state: FactoryState, customFilename?: string): void {
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const filename = customFilename || `Wunderkraf_ERP_Backup_${timestamp}.json`;

  const payload = {
    metadata: {
      application: 'Wünderkraf Paperware Manufacturing ERP',
      schemaVersion: '2026.3',
      exportedAt: new Date().toISOString(),
      jobCount: state.jobs?.length || 0,
      orderCount: state.packJobs?.length || 0,
      logCount: state.logs?.length || 0
    },
    data: state
  };

  const jsonStr = JSON.stringify(payload, null, 2);
  const blob = new Blob([jsonStr], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Validates and restores a database backup from an uploaded JSON file.
 */
export function importDatabaseBackup(file: File): Promise<FactoryState> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = async (e) => {
      try {
        const text = e.target?.result as string;
        const parsed = JSON.parse(text);

        const stateCandidate: FactoryState = parsed.data || parsed;

        if (!stateCandidate || typeof stateCandidate !== 'object') {
          throw new Error('Invalid JSON file structure');
        }

        if (!Array.isArray(stateCandidate.jobs)) {
          throw new Error('Backup file is missing required "jobs" array');
        }

        await persistFactoryState(stateCandidate, stateCandidate);
        resolve(stateCandidate);
      } catch (err: any) {
        reject(new Error(err.message || 'Failed to parse database backup JSON'));
      }
    };

    reader.onerror = () => {
      reject(new Error('Failed to read file from disk'));
    };

    reader.readAsText(file);
  });
}

/**
 * Prunes historical records older than specified days, moving them to archive collections.
 */
export function pruneFactoryState(
  state: FactoryState,
  olderThanDays: number = 30
): {
  prunedState: FactoryState;
  archivedJobsCount: number;
  archivedLogsCount: number;
} {
  const cutoffTime = Date.now() - olderThanDays * 24 * 60 * 60 * 1000;

  const activeJobs: Job[] = [];
  const newlyArchivedJobs: Job[] = [];

  (state.jobs || []).forEach((j) => {
    const isCompleted = j.stage === 'Completed' || (j.availableRolls === 0 && j.availableCuttingCrates === 0 && j.availableFormingCrates === 0 && (j.availableQcCrates || 0) === 0);
    if (isCompleted && j.runningBatches && j.runningBatches.length > 0) {
      const lastBatch = j.runningBatches[j.runningBatches.length - 1];
      const batchTime = lastBatch.endTime ? new Date(lastBatch.endTime).getTime() : 0;
      if (batchTime > 0 && batchTime < cutoffTime) {
        newlyArchivedJobs.push(j);
        return;
      }
    }
    activeJobs.push(j);
  });

  const activeLogs: LogEntry[] = [];
  const newlyArchivedLogs: LogEntry[] = [];

  (state.logs || []).forEach((l) => {
    const logTime = l.timestamp ? new Date(l.timestamp).getTime() : (l.rawDate ? new Date(l.rawDate).getTime() : 0);
    if (logTime > 0 && logTime < cutoffTime) {
      newlyArchivedLogs.push(l);
    } else {
      activeLogs.push(l);
    }
  });

  const prunedState: FactoryState = {
    ...state,
    jobs: activeJobs,
    logs: activeLogs,
    archivedJobs: [...(state.archivedJobs || []), ...newlyArchivedJobs],
    archivedLogs: [...(state.archivedLogs || []), ...newlyArchivedLogs]
  };

  return {
    prunedState,
    archivedJobsCount: newlyArchivedJobs.length,
    archivedLogsCount: newlyArchivedLogs.length
  };
}

/**
 * Checks storage quotas and estimates bytes currently consumed.
 */
export async function getStorageHealth(): Promise<{
  usedBytes: number;
  quotaBytes: number;
  percentage: number;
  isIndexedDBSupported: boolean;
  engine: string;
}> {
  const isIndexedDBSupported = typeof window !== 'undefined' && !!window.indexedDB;

  if (typeof navigator !== 'undefined' && navigator.storage && navigator.storage.estimate) {
    try {
      const estimate = await navigator.storage.estimate();
      const usedBytes = estimate.usage || 0;
      const quotaBytes = estimate.quota || 1024 * 1024 * 1024;
      const percentage = quotaBytes > 0 ? (usedBytes / quotaBytes) * 100 : 0;

      return {
        usedBytes,
        quotaBytes,
        percentage: Math.min(100, Math.round(percentage * 100) / 100),
        isIndexedDBSupported,
        engine: isIndexedDBSupported ? 'IndexedDB (Central Sync Bridge Enabled)' : 'localStorage'
      };
    } catch (e) {
      console.warn('[Storage] Storage estimate failed:', e);
    }
  }

  let approxBytes = 0;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key) {
        approxBytes += key.length * 2 + (localStorage.getItem(key)?.length || 0) * 2;
      }
    }
  } catch (e) {}

  return {
    usedBytes: approxBytes,
    quotaBytes: 5 * 1024 * 1024,
    percentage: Math.round((approxBytes / (5 * 1024 * 1024)) * 100),
    isIndexedDBSupported,
    engine: isIndexedDBSupported ? 'IndexedDB' : 'localStorage (5MB Max)'
  };
}

export function getCloudSyncStatus(): {
  isConfigured: boolean;
  projectId: string;
  deviceId: string;
  syncMode: CloudSyncMode;
  isStudio: boolean;
} {
  return {
    isConfigured: isFirebaseConfigured(),
    projectId: getFirebaseProjectId(),
    deviceId: LOCAL_DEVICE_ID,
    syncMode: getCloudSyncMode(),
    isStudio: isStudioOrDevEnvironment()
  };
}

export { testFirestoreConnection, getCloudSyncMode, setCloudSyncMode, isStudioOrDevEnvironment };
export type { CloudSyncMode };

// Attach automatic background sync triggers in browser environment
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    console.info('[Sync Bridge] Network connection restored. Flushing offline queue...');
    flushOfflineSyncQueue();
  });

  window.addEventListener('focus', () => {
    flushOfflineSyncQueue();
  });

  // Periodic queue flush & sync check every 15 seconds
  setInterval(() => {
    flushOfflineSyncQueue();
  }, 15000);
}
