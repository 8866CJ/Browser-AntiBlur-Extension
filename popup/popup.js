const statusValue = document.getElementById('statusValue');
const statusHint = document.getElementById('statusHint');
const enabledToggle = document.getElementById('enabledToggle');
const tabTitle = document.getElementById('tabTitle');
const tabUrl = document.getElementById('tabUrl');
const siteMatchValue = document.getElementById('siteMatchValue');
const siteHint = document.getElementById('siteHint');
const siteInput = document.getElementById('siteInput');
const addSiteButton = document.getElementById('addSiteButton');
const addCurrentSiteButton = document.getElementById('addCurrentSiteButton');
const siteList = document.getElementById('siteList');
const siteCount = document.getElementById('siteCount');
const logList = document.getElementById('logList');
const logCount = document.getElementById('logCount');
const refreshButton = document.getElementById('refreshButton');
const focusButton = document.getElementById('focusButton');
const clearLogsButton = document.getElementById('clearLogsButton');

let currentGlobalEnabled = true;
let currentEffectiveEnabled = true;
let currentLogs = [];
let currentSiteCache = [];
let currentSiteHostname = null;
let currentSiteCached = false;
let currentTabUrl = '';
let currentTabTitle = '';

function formatTime(value) {
  return new Intl.DateTimeFormat([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(new Date(value));
}

function normalizeSiteInput(value) {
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

// Keep long URLs readable in the small popup.
function shortenUrl(value) {
  if (!value) {
    return 'No URL available for this tab.';
  }

  try {
    const url = new URL(value);
    return url.href;
  } catch {
    return value;
  }
}

// Show whether the current page is active and whether it came from the cache.
function renderStatus() {
  statusValue.textContent = currentEffectiveEnabled ? 'Active' : 'Inactive';
  statusValue.classList.toggle('on', currentEffectiveEnabled);
  statusValue.classList.toggle('off', !currentEffectiveEnabled);
  enabledToggle.checked = currentGlobalEnabled;

  if (currentSiteHostname) {
    siteMatchValue.textContent = currentSiteCached ? `Cached: ${currentSiteHostname}` : `Not cached: ${currentSiteHostname}`;
    siteMatchValue.classList.toggle('active', currentSiteCached);
    siteMatchValue.classList.toggle('inactive', !currentSiteCached);
  } else {
    siteMatchValue.textContent = 'No website detected';
    siteMatchValue.classList.remove('active', 'inactive');
  }

  if (currentSiteCached && !currentGlobalEnabled) {
    statusHint.textContent = 'This website is cached, so protection auto-activates here even when global protection is off.';
  } else if (currentSiteCached) {
    statusHint.textContent = 'This website is cached and protection is active on this page.';
  } else if (!currentGlobalEnabled) {
    statusHint.textContent = 'Global protection is paused. Cached websites still turn on automatically when loaded.';
  } else {
    statusHint.textContent = 'Global protection is active on this page.';
  }
}

// Rebuild the website cache list from the latest saved entries.
function renderSiteCache() {
  siteList.innerHTML = '';
  siteCount.textContent = `${currentSiteCache.length} ${currentSiteCache.length === 1 ? 'site' : 'sites'}`;

  if (currentSiteCache.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = 'No cached websites yet.';
    siteList.appendChild(empty);
    return;
  }

  for (const site of currentSiteCache) {
    const item = document.createElement('article');
    item.className = 'cache-item';

    const name = document.createElement('p');
    name.className = 'cache-name';
    name.textContent = site;

    const removeButton = document.createElement('button');
    removeButton.className = 'cache-remove';
    removeButton.type = 'button';
    removeButton.textContent = 'Remove';
    removeButton.addEventListener('click', () => {
      void removeSite(site);
    });

    item.append(name, removeButton);
    siteList.appendChild(item);
  }
}

// Rebuild the log list from the latest saved entries.
function renderLogs() {
  logList.innerHTML = '';
  logCount.textContent = `${currentLogs.length} ${currentLogs.length === 1 ? 'entry' : 'entries'}`;

  if (currentLogs.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = 'No log entries yet.';
    logList.appendChild(empty);
    return;
  }

  const items = [...currentLogs].reverse();
  for (const log of items) {
    const item = document.createElement('article');
    item.className = 'log-item';

    const meta = document.createElement('div');
    meta.className = 'log-meta';

    const scope = document.createElement('span');
    scope.className = 'log-scope';
    scope.textContent = log.scope || 'event';

    const time = document.createElement('span');
    time.textContent = formatTime(log.time);

    meta.append(scope, time);

    const message = document.createElement('p');
    message.className = 'log-message';
    message.textContent = log.message || 'Event recorded.';

    item.append(meta, message);
    logList.appendChild(item);
  }
}

// Read the current tab so the user can see where the extension applies.
async function loadActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  currentTabUrl = tab?.url || '';
  currentTabTitle = tab?.title || '';
  currentSiteHostname = normalizeSiteInput(currentTabUrl);

  if (!tab) {
    tabTitle.textContent = 'No active tab found.';
    tabUrl.textContent = 'Open a page to control it.';
    currentSiteHostname = null;
    currentSiteCached = false;
    renderStatus();
    return;
  }

  tabTitle.textContent = currentTabTitle || 'Untitled tab';
  tabUrl.textContent = shortenUrl(tab.url);
}

// Load the saved state and logs from extension storage.
async function loadState() {
  const data = await chrome.runtime.sendMessage({
    type: 'GET_STATE',
    url: currentTabUrl,
  });

  currentGlobalEnabled = data?.enabled ?? true;
  currentEffectiveEnabled = data?.effectiveEnabled ?? currentGlobalEnabled;
  currentSiteCache = Array.isArray(data?.siteCache) ? data.siteCache : [];
  currentSiteCached = Boolean(data?.siteCached);
  currentSiteHostname = data?.siteHostname ?? currentSiteHostname;
  currentLogs = Array.isArray(data?.logs) ? data.logs : [];
  renderStatus();
  renderSiteCache();
  renderLogs();
}

// Ask the background worker to switch protection on or off.
async function setEnabled(enabled) {
  await chrome.runtime.sendMessage({
    type: 'SET_ENABLED',
    enabled,
    source: 'popup',
  });
}

// Add a website to the cache.
async function addSite(site) {
  const hostname = normalizeSiteInput(site);
  if (!hostname) {
    siteHint.textContent = 'Enter a valid website name such as example.com.';
    return;
  }

  const response = await chrome.runtime.sendMessage({
    type: 'ADD_SITE_CACHE',
    site: hostname,
  });

  if (!response?.ok) {
    siteHint.textContent = 'That website could not be added.';
    return;
  }

  siteInput.value = '';
  siteHint.textContent = `${hostname} was added to the cache.`;
}

// Remove one website from the cache.
async function removeSite(site) {
  await chrome.runtime.sendMessage({
    type: 'REMOVE_SITE_CACHE',
    site,
  });
}

// Bring the active tab and its window back to the front.
async function focusCurrentTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  if (!tab?.id) {
    return;
  }

  await chrome.runtime.sendMessage({
    type: 'FOCUS_TAB',
    tabId: tab.id,
  });
}

// Clear the saved event log from storage.
async function clearLogs() {
  await chrome.runtime.sendMessage({ type: 'CLEAR_LOGS' });
  currentLogs = [];
  renderLogs();
}

// Refresh both the toggle state and the active tab details.
async function refreshAll() {
  await loadActiveTab();
  await loadState();
}

enabledToggle.addEventListener('change', () => {
  void setEnabled(enabledToggle.checked);
});

addSiteButton.addEventListener('click', () => {
  void addSite(siteInput.value);
});

addCurrentSiteButton.addEventListener('click', () => {
  void addSite(currentSiteHostname || currentTabUrl);
});

siteInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    void addSite(siteInput.value);
  }
});

refreshButton.addEventListener('click', () => {
  void refreshAll();
});

focusButton.addEventListener('click', () => {
  void focusCurrentTab();
});

clearLogsButton.addEventListener('click', () => {
  void clearLogs();
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local') {
    return;
  }

  if (changes.antiBlurState) {
    currentGlobalEnabled = changes.antiBlurState.newValue?.enabled ?? true;
    currentEffectiveEnabled = currentGlobalEnabled || currentSiteCached;
    renderStatus();
  }

  if (changes.antiBlurLogs) {
    currentLogs = Array.isArray(changes.antiBlurLogs.newValue) ? changes.antiBlurLogs.newValue : [];
    renderLogs();
  }

  if (changes.antiBlurSiteCache) {
    currentSiteCache = Array.isArray(changes.antiBlurSiteCache.newValue) ? changes.antiBlurSiteCache.newValue : [];
    currentSiteCached = Boolean(currentSiteHostname && currentSiteCache.some((site) => currentSiteHostname === site || currentSiteHostname.endsWith(`.${site}`)));
    currentEffectiveEnabled = currentGlobalEnabled || currentSiteCached;
    renderStatus();
    renderSiteCache();
  }
});

void refreshAll();
