const PAGE_SOURCE = 'antiBlur-page';
const EXTENSION_SOURCE = 'antiBlur-extension';
let latestEnabled = null;

function postStateToPage(enabled) {
  window.postMessage(
    {
      source: EXTENSION_SOURCE,
      type: 'SET_STATE',
      enabled,
    },
    '*',
  );
}

// Ask the background worker for the saved toggle state, then pass it into the page.
async function syncStateFromBackground() {
  const response = await chrome.runtime.sendMessage({ type: 'GET_STATE' });
  if (response && typeof response.effectiveEnabled === 'boolean') {
    latestEnabled = response.effectiveEnabled;
    postStateToPage(response.effectiveEnabled);
  }
}

window.addEventListener('message', (event) => {
  if (event.source !== window || !event.data || event.data.source !== PAGE_SOURCE) {
    return;
  }

  if (event.data.type === 'PAGE_READY') {
    if (typeof latestEnabled === 'boolean') {
      postStateToPage(latestEnabled);
      return;
    }

    void syncStateFromBackground();
    return;
  }

  if (event.data.type === 'PAGE_LOG') {
    void chrome.runtime.sendMessage({
      type: 'ADD_LOG',
      log: event.data.log,
    });
  }
});

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type !== 'SET_ENABLED') {
    return;
  }

  latestEnabled = Boolean(message.enabled);
  postStateToPage(latestEnabled);
});

// Tell the background worker to load the page-world bridge for this tab.
void chrome.runtime.sendMessage({ type: 'INJECT_BRIDGE' });
