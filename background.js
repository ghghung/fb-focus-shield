importScripts("defaults.js");

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.get(null, (existing) => {
    const defaults = self.FB_FOCUS_DEFAULTS;
    const toSet = {};

    for (const key of Object.keys(defaults)) {
      if (existing[key] === undefined) {
        toSet[key] = defaults[key];
      }
    }

    if (Object.keys(toSet).length > 0) {
      chrome.storage.local.set(toSet);
    }
  });
});