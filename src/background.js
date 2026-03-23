const STATE_KEY = 'antiBlurState';
const LOGS_KEY = 'antiBlurLogs';
const SITE_CACHE_KEY = 'antiBlurSiteCache';
const DEFAULT_ENABLED = true;
const MAX_LOGS = 200;

function nowIso() {
  return new Date().toISOString();
}

function normalizeHostname(value) {
  if (!value) {
    return null;
  }

  const text = String(value).trim();
  if (!text) {
    return null;
  }

  try {
    return new URL(text).hostname.toLowerCase();
  } catch {
    try {
      return new URL(`https://${text}`).hostname.toLowerCase();
    } catch {
      return null;
    }
  }
}

function getHostnameFromUrl(url) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function isHostnameCached(hostname, cache) {
  if (!hostname || !Array.isArray(cache)) {
    return false;
  }

  return cache.some((cachedHost) => hostname === cachedHost || hostname.endsWith(`.${cachedHost}`));
}

function normalizeCache(cache) {
  const seen = new Set();
  const result = [];

  for (const entry of Array.isArray(cache) ? cache : []) {
    const hostname = normalizeHostname(entry);
    if (!hostname || seen.has(hostname)) {
      continue;
    }

    seen.add(hostname);
    result.push(hostname);
  }

  return result.sort((left, right) => left.localeCompare(right));
}

// Build one log row that the popup can display later.
function buildLogEntry({ scope, message, tabId = null, url = null, level = 'info' }) {
  return {
    id: crypto.randomUUID(),
    time: nowIso(),
    scope,
    level,
    tabId,
    url,
    message,
  };
}

// Read the saved toggle state, falling back to enabled the first time.
async function readState() {
  const data = await chrome.storage.local.get([STATE_KEY]);
  const enabled = data[STATE_KEY]?.enabled;
  return {
    enabled: typeof enabled === 'boolean' ? enabled : DEFAULT_ENABLED,
  };
}

async function readSiteCache() {
  const data = await chrome.storage.local.get([SITE_CACHE_KEY]);
  return normalizeCache(data[SITE_CACHE_KEY]);
}

async function readContext(url) {
  const [state, siteCache] = await Promise.all([readState(), readSiteCache()]);
  const hostname = getHostnameFromUrl(url);
  const cached = isHostnameCached(hostname, siteCache);

  return {
    enabled: state.enabled,
    siteCache,
    siteHostname: hostname,
    siteCached: cached,
    effectiveEnabled: state.enabled || cached,
  };
}

// Show a simple ON/OFF badge in the toolbar.
async function updateBadge(enabled) {
  await chrome.action.setBadgeBackgroundColor({ color: enabled ? '#0f8f5f' : '#8d98a7' });
  await chrome.action.setBadgeText({ text: enabled ? 'ON' : 'OFF' });
}

// Keep only the newest logs so storage does not grow forever.
async function appendLog(entry) {
  const data = await chrome.storage.local.get([LOGS_KEY]);
  const logs = Array.isArray(data[LOGS_KEY]) ? data[LOGS_KEY] : [];
  logs.push(entry);
  await chrome.storage.local.set({ [LOGS_KEY]: logs.slice(-MAX_LOGS) });
}

async function saveSiteCache(siteCache) {
  await chrome.storage.local.set({ [SITE_CACHE_KEY]: normalizeCache(siteCache) });
}

async function refreshVisibleTabs() {
  const tabs = await chrome.tabs.query({ url: ['http://*/*', 'https://*/*', 'file://*/*'] });
  await Promise.allSettled(
    tabs.map(async (tab) => {
      if (!tab.id) {
        return;
      }

      const context = await readContext(tab.url);
      await chrome.tabs.sendMessage(tab.id, {
        type: 'SET_ENABLED',
        enabled: context.effectiveEnabled,
      });
    }),
  );
}

// Send the latest toggle state to every normal webpage tab.
async function injectBridge(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ['src/page-bridge.js'],
    world: 'MAIN',
  });
}

// Update storage, the badge, and the log when the user changes the toggle.
async function setEnabled(enabled, source, tabId = null, url = null) {
  await chrome.storage.local.set({ [STATE_KEY]: { enabled } });
  await updateBadge(enabled);

  await appendLog(
    buildLogEntry({
      scope: 'background',
      message: enabled ? `Protection enabled from ${source}.` : `Protection disabled from ${source}.`,
      tabId,
      url,
    }),
  );

  await refreshVisibleTabs();
}

async function clearLogs() {
  await chrome.storage.local.set({ [LOGS_KEY]: [] });
}

async function addSiteToCache(rawSite) {
  const hostname = normalizeHostname(rawSite);
  if (!hostname) {
    return { ok: false, reason: 'invalid' };
  }

  const siteCache = await readSiteCache();
  if (!siteCache.includes(hostname)) {
    siteCache.push(hostname);
    await saveSiteCache(siteCache);
    await appendLog(
      buildLogEntry({
        scope: 'background',
        message: `Added ${hostname} to the site cache.`,
      }),
    );
    await refreshVisibleTabs();
  }

  return { ok: true, hostname };
}

async function removeSiteFromCache(rawSite) {
  const hostname = normalizeHostname(rawSite);
  if (!hostname) {
    return { ok: false, reason: 'invalid' };
  }

  const siteCache = await readSiteCache();
  const nextCache = siteCache.filter((entry) => entry !== hostname);
  if (nextCache.length !== siteCache.length) {
    await saveSiteCache(nextCache);
    await appendLog(
      buildLogEntry({
        scope: 'background',
        message: `Removed ${hostname} from the site cache.`,
      }),
    );
    await refreshVisibleTabs();
  }

  return { ok: true, hostname };
}

// Make sure the extension always has the storage keys it expects.
async function ensureDefaults() {
  const current = await chrome.storage.local.get([STATE_KEY, LOGS_KEY, SITE_CACHE_KEY]);

  if (current[STATE_KEY] === undefined) {
    await chrome.storage.local.set({ [STATE_KEY]: { enabled: DEFAULT_ENABLED } });
  }

  if (!Array.isArray(current[LOGS_KEY])) {
    await chrome.storage.local.set({ [LOGS_KEY]: [] });
  }

  if (!Array.isArray(current[SITE_CACHE_KEY])) {
    await chrome.storage.local.set({ [SITE_CACHE_KEY]: [] });
  } else {
    await saveSiteCache(current[SITE_CACHE_KEY]);
  }

  const state = await readState();
  await updateBadge(state.enabled);
}

chrome.runtime.onInstalled.addListener(() => {
  void ensureDefaults();
});

chrome.runtime.onStartup.addListener(() => {
  void ensureDefaults();
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  void (async () => {
    if (message?.type === 'GET_STATE') {
      const context = await readContext(message.url ?? sender.tab?.url ?? null);
      const data = await chrome.storage.local.get([LOGS_KEY]);
      sendResponse({
        enabled: context.enabled,
        effectiveEnabled: context.effectiveEnabled,
        siteCached: context.siteCached,
        siteHostname: context.siteHostname,
        siteCache: context.siteCache,
        logs: Array.isArray(data[LOGS_KEY]) ? data[LOGS_KEY] : [],
      });
      return;
    }

    if (message?.type === 'SET_ENABLED') {
      await setEnabled(Boolean(message.enabled), message.source || 'unknown', sender.tab?.id ?? null, sender.tab?.url ?? null);
      sendResponse({ ok: true });
      return;
    }

    if (message?.type === 'ADD_SITE_CACHE') {
      const result = await addSiteToCache(message.site);
      sendResponse(result);
      return;
    }

    if (message?.type === 'REMOVE_SITE_CACHE') {
      const result = await removeSiteFromCache(message.site);
      sendResponse(result);
      return;
    }

    if (message?.type === 'GET_SITE_CACHE') {
      sendResponse({ ok: true, siteCache: await readSiteCache() });
      return;
    }

    if (message?.type === 'INJECT_BRIDGE') {
      const tabId = sender.tab?.id ?? null;
      if (tabId !== null) {
        await injectBridge(tabId);
      }

      sendResponse({ ok: true });
      return;
    }

    if (message?.type === 'ADD_LOG') {
      const log = message.log || {};
      await appendLog(
        buildLogEntry({
          scope: log.scope || 'page',
          level: log.level || 'info',
          message: log.message || 'Event recorded.',
          tabId: sender.tab?.id ?? null,
          url: sender.tab?.url ?? log.url ?? null,
        }),
      );
      sendResponse({ ok: true });
      return;
    }

    if (message?.type === 'CLEAR_LOGS') {
      await clearLogs();
      sendResponse({ ok: true });
      return;
    }

    if (message?.type === 'FOCUS_TAB') {
      const tabId = message.tabId ?? sender.tab?.id ?? null;
      if (tabId !== null) {
        const tab = await chrome.tabs.get(tabId);
        await chrome.tabs.update(tabId, { active: true });
        if (typeof tab.windowId === 'number') {
          await chrome.windows.update(tab.windowId, { focused: true });
        }
        await appendLog(
          buildLogEntry({
            scope: 'background',
            message: 'Current tab was brought to the front.',
            tabId,
            url: tab.url ?? null,
          }),
        );
      }

      sendResponse({ ok: true });
      return;
    }

    sendResponse({ ok: false });
  })();

  return true;
});
