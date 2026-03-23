(() => {
  const SOURCE = 'antiBlur-page';
  if (window.__antiBlurBridgeInstalled) {
    return;
  }

  window.__antiBlurBridgeInstalled = true;

  const state = {
    enabled: false,
    applied: false,
    originalsCaptured: false,
    originalOnBlur: null,
    originalOnFocus: null,
    shadowedProperties: [],
    listeners: [],
  };

  // Send a log message back to the extension popup through the content script.
  function emitLog(message, level = 'info') {
    window.postMessage(
      {
        source: SOURCE,
        type: 'PAGE_LOG',
        log: {
          time: new Date().toISOString(),
          level,
          scope: 'page',
          message,
          url: location.href,
        },
      },
      '*',
    );
  }

  // Save the page's original blur and focus handlers so they can be restored.
  function captureOriginalHandlers() {
    if (state.originalsCaptured) {
      return;
    }

    state.originalOnBlur = window.onblur;
    state.originalOnFocus = window.onfocus;
    state.originalsCaptured = true;
  }

  // Put the original handlers back when protection is turned off.
  function restoreOriginalHandlers() {
    if (!state.originalsCaptured) {
      return;
    }

    window.onblur = state.originalOnBlur;
    window.onfocus = state.originalOnFocus;
    state.originalsCaptured = false;
    state.originalOnBlur = null;
    state.originalOnFocus = null;
  }

  // Replace a document property with a safer visible-state value.
  function shadowDocumentGetter(name, getter) {
    try {
      Object.defineProperty(document, name, {
        configurable: true,
        enumerable: true,
        get: getter,
      });
      state.shadowedProperties.push(name);
      return true;
    } catch (error) {
      emitLog(`Could not override document.${name}.`, 'warn');
      return false;
    }
  }

  // Replace a document method with a version that reports the page as visible.
  function shadowDocumentFunction(name, implementation) {
    try {
      Object.defineProperty(document, name, {
        configurable: true,
        enumerable: true,
        value: implementation,
      });
      state.shadowedProperties.push(name);
      return true;
    } catch (error) {
      emitLog(`Could not override document.${name}.`, 'warn');
      return false;
    }
  }

  // Remove the temporary properties we added during protection mode.
  function clearShadowedProperties() {
    while (state.shadowedProperties.length > 0) {
      const name = state.shadowedProperties.pop();
      try {
        delete document[name];
      } catch {
        // Deleting a host property can fail on some pages; that is fine.
      }
    }
  }

  // Stop the page from seeing focus and visibility events while protection is on.
  function preventPageEvent(event) {
    if (!state.enabled) {
      return;
    }

    event.stopImmediatePropagation();
    event.stopPropagation();

    if (typeof event.preventDefault === 'function') {
      event.preventDefault();
    }
  }

  // Attach the listeners that suppress blur, focus, and visibility changes.
  function installListeners() {
    if (state.listeners.length > 0) {
      return;
    }

    const blurHandler = (event) => {
      preventPageEvent(event);
      emitLog('Suppressed a blur event from the page.', 'debug');
    };

    const focusHandler = (event) => {
      preventPageEvent(event);
      emitLog('Suppressed a focus event from the page.', 'debug');
    };

    const visibilityHandler = (event) => {
      preventPageEvent(event);
      emitLog('Suppressed a visibilitychange event from the page.', 'debug');
    };

    window.addEventListener('blur', blurHandler, true);
    window.addEventListener('focus', focusHandler, true);
    document.addEventListener('visibilitychange', visibilityHandler, true);

    state.listeners.push(['blur', blurHandler]);
    state.listeners.push(['focus', focusHandler]);
    state.listeners.push(['visibilitychange', visibilityHandler]);
  }

  // Remove the listeners once the user disables protection.
  function removeListeners() {
    while (state.listeners.length > 0) {
      const [type, handler] = state.listeners.pop();
      if (type === 'visibilitychange') {
        document.removeEventListener(type, handler, true);
      } else {
        window.removeEventListener(type, handler, true);
      }
    }
  }

  // Turn the anti-blur behavior on for the current page.
  function applyOverrides() {
    if (state.applied) {
      return;
    }

    captureOriginalHandlers();
    installListeners();

    window.onblur = null;
    window.onfocus = null;

    shadowDocumentGetter('hidden', () => false);
    shadowDocumentGetter('visibilityState', () => 'visible');
    shadowDocumentGetter('webkitHidden', () => false);
    shadowDocumentGetter('webkitVisibilityState', () => 'visible');
    shadowDocumentFunction('hasFocus', () => true);

    state.enabled = true;
    state.applied = true;
    emitLog('Anti-blur protections are active.', 'info');
  }

  // Turn the anti-blur behavior off and restore the page's original behavior.
  function restoreOverrides() {
    if (!state.applied) {
      return;
    }

    removeListeners();
    clearShadowedProperties();
    restoreOriginalHandlers();

    state.enabled = false;
    state.applied = false;
    emitLog('Anti-blur protections were turned off.', 'info');
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data || event.data.source !== 'antiBlur-extension') {
      return;
    }

    if (event.data.type === 'SET_STATE') {
      if (Boolean(event.data.enabled)) {
        applyOverrides();
      } else {
        restoreOverrides();
      }
    }
  });

  window.postMessage({ source: SOURCE, type: 'PAGE_READY' }, '*');
})();
