(function () {
  "use strict";

  const DEFAULTS = window.FB_FOCUS_DEFAULTS;
  let state = structuredClone(DEFAULTS);

  if (new URLSearchParams(location.search).get("full") === "1") {
    document.body.classList.add("full-page");
  }

  const els = {
    enabledToggle: document.getElementById("enabledToggle"),
    autoSkipReelsToggle: document.getElementById("autoSkipReelsToggle"),
    hideReelsTrayToggle: document.getElementById("hideReelsTrayToggle"),
    hideAllSuggestedToggle: document.getElementById("hideAllSuggestedToggle"),
    previewModeToggle: document.getElementById("previewModeToggle"),
    hiddenPostsCount: document.getElementById("hiddenPostsCount"),
    hiddenReelsCount: document.getElementById("hiddenReelsCount"),
    resetStatsBtn: document.getElementById("resetStatsBtn"),
    restoreDefaultsBtn: document.getElementById("restoreDefaultsBtn"),
    openFullBtn: document.getElementById("openFullBtn"),
    saveStatus: document.getElementById("saveStatus"),

    zone1Chips: document.getElementById("zone1Chips"),
    zone1Input: document.getElementById("zone1Input"),
    zone2Chips: document.getElementById("zone2Chips"),
    zone2Input: document.getElementById("zone2Input"),
    zone3Chips: document.getElementById("zone3Chips"),
    zone3Input: document.getElementById("zone3Input")
  };

  function showSaved() {
    els.saveStatus.textContent = "Đã lưu!";
    clearTimeout(els.saveStatus._t);
    els.saveStatus._t = setTimeout(() => {
      els.saveStatus.textContent = "Đã lưu tự động";
    }, 1200);
  }

  function saveState(partial) {
    Object.assign(state, partial);
    chrome.storage.local.set(partial, showSaved);
  }

  function renderChips(zoneKey, container, isHashtag = false) {
    container.innerHTML = "";
    const items = state[zoneKey] || [];

    items.forEach((item, index) => {
      const chip = document.createElement("span");
      chip.className = isHashtag ? "chip hashtag" : "chip";

      const label = document.createElement("span");
      label.textContent = item;

      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.textContent = "×";
      removeBtn.title = "Xóa";
      removeBtn.addEventListener("click", () => {
        const next = state[zoneKey].filter((_, i) => i !== index);
        saveState({ [zoneKey]: next });
        renderChips(zoneKey, container, isHashtag);
      });

      chip.appendChild(label);
      chip.appendChild(removeBtn);
      container.appendChild(chip);
    });
  }

  function addItemsToZone(zoneKey, rawText, { splitByComma = true, splitBySpace = false, isHashtag = false }, chipsContainer) {
    let tokens = [rawText];

    if (splitBySpace) {
      tokens = rawText.split(/[\s,\n]+/);
    } else if (splitByComma) {
      tokens = rawText.split(/[,\n]+/);
    }

    const current = state[zoneKey] || [];
    const existingLower = new Set(current.map((s) => s.toLowerCase()));
    let changed = false;

    for (let token of tokens) {
      token = token.trim();
      if (!token) continue;

      if (isHashtag) {
        if (!token.startsWith("#")) token = "#" + token;
        if (token === "#") continue;
      }

      if (!existingLower.has(token.toLowerCase())) {
        existingLower.add(token.toLowerCase());
        current.push(token);
        changed = true;
      }
    }

    if (changed) {
      saveState({ [zoneKey]: current });
      renderChips(zoneKey, chipsContainer, isHashtag);
    }
  }

  function bindTagInput(inputEl, chipsEl, zoneKey, options) {
    inputEl.addEventListener("keydown", (e) => {
      const triggerKeys = options.splitBySpace
        ? ["Enter", ",", " "]
        : ["Enter", ","];

      if (triggerKeys.includes(e.key)) {
        e.preventDefault();
        if (inputEl.value.trim()) {
          addItemsToZone(zoneKey, inputEl.value, options, chipsEl);
          inputEl.value = "";
        }
      }
    });

    inputEl.addEventListener("paste", (e) => {
      const pasted = (e.clipboardData || window.clipboardData).getData("text");
      if (pasted && (pasted.includes(",") || pasted.includes("\n") || (options.splitBySpace && pasted.includes(" ")))) {
        e.preventDefault();
        addItemsToZone(zoneKey, pasted, options, chipsEl);
        inputEl.value = "";
      }
    });

    inputEl.addEventListener("blur", () => {
      if (inputEl.value.trim()) {
        addItemsToZone(zoneKey, inputEl.value, options, chipsEl);
        inputEl.value = "";
      }
    });
  }

  function renderAll() {
    els.enabledToggle.checked = !!state.enabled;
    els.autoSkipReelsToggle.checked = !!state.autoSkipReels;
    els.hideReelsTrayToggle.checked = !!state.hideReelsTrayOnFeed;
    els.hideAllSuggestedToggle.checked = !!state.hideAllSuggested;
    els.previewModeToggle.checked = !!state.previewMode;

    els.hiddenPostsCount.textContent = state.stats?.hiddenPosts || 0;
    els.hiddenReelsCount.textContent = state.stats?.hiddenReels || 0;

    renderChips("zone1Entities", els.zone1Chips, false);
    renderChips("zone2Tags", els.zone2Chips, false);
    renderChips("zone3Hashtags", els.zone3Chips, true);
  }

  els.enabledToggle.addEventListener("change", () => saveState({ enabled: els.enabledToggle.checked }));
  els.autoSkipReelsToggle.addEventListener("change", () => saveState({ autoSkipReels: els.autoSkipReelsToggle.checked }));
  els.hideReelsTrayToggle.addEventListener("change", () => saveState({ hideReelsTrayOnFeed: els.hideReelsTrayToggle.checked }));
  els.hideAllSuggestedToggle.addEventListener("change", () => saveState({ hideAllSuggested: els.hideAllSuggestedToggle.checked }));
  els.previewModeToggle.addEventListener("change", () => saveState({ previewMode: els.previewModeToggle.checked }));

  els.resetStatsBtn.addEventListener("click", () => {
    saveState({ stats: { hiddenPosts: 0, hiddenReels: 0 } });
    renderAll();
  });

  els.restoreDefaultsBtn.addEventListener("click", () => {
    if (!confirm("Khôi phục lại toàn bộ danh sách từ khóa mặc định về League of Legends?")) return;
    saveState({
      zone1Entities: [...DEFAULTS.zone1Entities],
      zone2Tags: [...DEFAULTS.zone2Tags],
      zone3Hashtags: [...DEFAULTS.zone3Hashtags]
    });
    renderAll();
  });

  els.openFullBtn.addEventListener("click", () => {
    chrome.tabs.create({ url: chrome.runtime.getURL("popup.html?full=1") });
  });

  document.querySelectorAll(".clear-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const zone = btn.dataset.zone;
      if (!confirm("Bạn chắc chắn muốn xóa toàn bộ mục trong vùng này?")) return;
      saveState({ [zone]: [] });
      renderAll();
    });
  });

  bindTagInput(els.zone1Input, els.zone1Chips, "zone1Entities", {
    splitByComma: true,
    splitBySpace: false,
    isHashtag: false
  });

  bindTagInput(els.zone2Input, els.zone2Chips, "zone2Tags", {
    splitByComma: true,
    splitBySpace: false,
    isHashtag: false
  });

  bindTagInput(els.zone3Input, els.zone3Chips, "zone3Hashtags", {
    splitByComma: true,
    splitBySpace: true,
    isHashtag: true
  });

  chrome.storage.local.get(DEFAULTS, (res) => {
    state = res;
    renderAll();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.stats) {
      state.stats = changes.stats.newValue;
      els.hiddenPostsCount.textContent = state.stats?.hiddenPosts || 0;
      els.hiddenReelsCount.textContent = state.stats?.hiddenReels || 0;
    }
  });
})();