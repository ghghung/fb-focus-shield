(function () {
  "use strict";

  const DEFAULTS = window.FB_FOCUS_DEFAULTS;
  let config = structuredClone(DEFAULTS);

  let compiledRules = {
    zone1: [],
    zone2: [],
    zone3: []
  };

  let scanTimer = null;
  let lastUrl = location.href;
  let lastReelSkipAt = 0;
  let consecutiveReelSkips = 0;
  const countedElements = new WeakSet();
  const tempRevealed = new WeakSet();
  const countedReelKeys = new Set();

  const POST_MENU_SELECTOR = [
    '[aria-label^="Hành động đối với bài viết này"]',
    '[aria-label^="Hành động với bài viết này"]',
    '[aria-label^="Actions for this post"]',
    '[aria-label^="Ẩn bài viết"]',
    '[aria-label^="Hide post"]',
    '[aria-label^="Ẩn quảng cáo"]',
    '[aria-label^="Hide ad"]'
  ].join(",");

  const POST_ANCHOR_SELECTOR = [
    POST_MENU_SELECTOR,
    '[aria-posinset]',
    '[data-pagelet^="FeedUnit_"]',
    '[data-ad-rendering-role="story_message"]',
    '[data-ad-preview="message"]',
    '[aria-label^="Bày tỏ cảm xúc Thích"]',
    '[aria-label="Thích"]',
    '[aria-label="Like"]'
  ].join(",");

  // --- Chuẩn hóa văn bản ---
  function normalizeText(str) {
    return (str || "")
      .normalize("NFC")
      .replace(/[\u200B-\u200F\uFEFF\u2060]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  }

  function stripDecoyFacebookText(str) {
    return str.replace(/(?:\bfacebook\b\s*){3,}/gi, " ").trim();
  }

  function escapeRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function compileRules() {
    compiledRules.zone1 = (config.zone1Entities || [])
      .map((s) => normalizeText(s))
      .filter(Boolean)
      .map((term) => ({
        raw: term,
        regex:
          term.length <= 3
            ? new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapeRegex(term)}(?:[^\\p{L}\\p{N}]|$)`, "u")
            : null
      }));

    compiledRules.zone2 = (config.zone2Tags || [])
      .map((s) => normalizeText(s))
      .filter(Boolean)
      .map((term) => ({
        raw: term,
        regex:
          term.length <= 3
            ? new RegExp(`(?:^|[^\\p{L}\\p{N}])${escapeRegex(term)}(?:[^\\p{L}\\p{N}]|$)`, "u")
            : null
      }));

    compiledRules.zone3 = (config.zone3Hashtags || [])
      .map((s) => {
        let t = normalizeText(s);
        if (!t) return null;
        if (!t.startsWith("#")) t = "#" + t;
        return t;
      })
      .filter(Boolean)
      .map((tag) => ({
        raw: tag,
        regex: new RegExp(`(?:^|[^\\p{L}\\p{N}_])${escapeRegex(tag)}(?![\\p{L}\\p{N}_])`, "u")
      }));
  }

  // --- Trích xuất text bỏ qua bình luận và chữ nhiễu ---
  function collectInnerTextWithoutComments(node, isRoot) {
    if (!node || node.nodeType !== Node.ELEMENT_NODE) return "";

    const tag = node.tagName;
    if (tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT" || tag === "SVG" || tag === "FORM") {
      return "";
    }
    if (node.classList && node.classList.contains("fb-focus-preview-bar")) {
      return "";
    }
    if (!isRoot && node.getAttribute("role") === "article") {
      return "";
    }

    if (!node.querySelector('[role="article"], form, .fb-focus-preview-bar')) {
      return node.innerText || "";
    }

    let out = "";
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        if (child.nodeValue) out += " " + child.nodeValue;
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        const t = collectInnerTextWithoutComments(child, false);
        if (t) out += " " + t;
      }
    }
    return out;
  }

  function extractPostTexts(postEl) {
    const rawFull = normalizeText(collectInnerTextWithoutComments(postEl, true));
    const fullText = stripDecoyFacebookText(rawFull);

    const headerChunks = [];
    const headerSelectors = [
      "h1", "h2", "h3", "h4",
      "strong",
      '[data-ad-rendering-role="profile_name"]',
      'a[href*="/gaming/"]',
      'a[href*="/games/"]',
      'a[href*="/groups/"]'
    ].join(",");

    postEl.querySelectorAll(headerSelectors).forEach((n) => {
      const parentArt = n.closest('[role="article"]');
      if (parentArt && parentArt !== postEl && postEl.contains(parentArt)) return;
      const t = stripDecoyFacebookText(normalizeText(n.innerText || n.textContent || ""));
      if (t) headerChunks.push(t);
    });

    const hashtagChunks = [];
    postEl.querySelectorAll('a[href*="/hashtag/"]').forEach((a) => {
      const parentArt = a.closest('[role="article"]');
      if (parentArt && parentArt !== postEl && postEl.contains(parentArt)) return;
      const t = normalizeText(a.innerText || a.textContent || "");
      if (t) hashtagChunks.push(t);
    });

    if (fullText) {
      headerChunks.push(fullText.slice(0, 600));
    }

    return {
      headerText: headerChunks.join(" "),
      fullText: fullText + (hashtagChunks.length ? " " + hashtagChunks.join(" ") : "")
    };
  }

  function isSuggestedContent(text) {
    return (
      text.includes("gợi ý cho bạn") ||
      text.includes("suggested for you") ||
      text.includes("reels và video ngắn") ||
      text.includes("reels and short videos")
    );
  }

  function matchTextAgainstRules(headerText, fullText) {
    if (config.hideAllSuggested && isSuggestedContent(fullText)) {
      return { matched: true, zone: "Đề xuất", keyword: "Bài viết / Reels gợi ý" };
    }

    for (const rule of compiledRules.zone1) {
      const hit = rule.regex ? rule.regex.test(headerText) : headerText.includes(rule.raw);
      if (hit) {
        return { matched: true, zone: "Vùng 1 (Trang/Nhóm/Game)", keyword: rule.raw };
      }
    }

    for (const rule of compiledRules.zone2) {
      const hit = rule.regex ? rule.regex.test(fullText) : fullText.includes(rule.raw);
      if (hit) {
        return { matched: true, zone: "Vùng 2 (Tag)", keyword: rule.raw };
      }
    }

    for (const rule of compiledRules.zone3) {
      if (rule.regex.test(fullText)) {
        return { matched: true, zone: "Vùng 3 (Hashtag)", keyword: rule.raw };
      }
    }

    return { matched: false };
  }

  // --- Thống kê & Ẩn bài ---
  function incrementStat(type) {
    if (type === "post") {
      config.stats.hiddenPosts = (config.stats.hiddenPosts || 0) + 1;
    } else {
      config.stats.hiddenReels = (config.stats.hiddenReels || 0) + 1;
    }
    chrome.storage.local.set({ stats: config.stats });
  }

  function escapeHtml(str) {
    return str
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function applyHideToPost(el, matchInfo, statType = "post") {
    if (tempRevealed.has(el)) return;

    if (config.previewMode) {
      if (el.dataset.fbFocusPreview === "1") return;
      el.dataset.fbFocusPreview = "1";

      Array.from(el.children).forEach((child) => {
        if (!child.classList.contains("fb-focus-preview-bar")) {
          child.classList.add("fb-focus-hidden-el");
        }
      });

      el.classList.add("fb-focus-preview-wrap");
      const bar = document.createElement("div");
      bar.className = "fb-focus-preview-bar";
      bar.innerHTML = `<span>🛡️ <strong>FB Focus Shield</strong> đã ẩn (${escapeHtml(matchInfo.zone)}: <code>${escapeHtml(matchInfo.keyword)}</code>)</span>`;

      const btn = document.createElement("button");
      btn.className = "fb-focus-preview-btn";
      btn.textContent = "Hiện tạm";
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        tempRevealed.add(el);
        restoreElement(el);
      });

      bar.appendChild(btn);
      el.prepend(bar);
    } else {
      el.classList.add("fb-focus-hidden-el");
    }

    el.dataset.fbFocusHidden = "1";
    if (!countedElements.has(el)) {
      countedElements.add(el);
      incrementStat(statType);
    }
  }

  function restoreElement(el) {
    el.classList.remove("fb-focus-hidden-el", "fb-focus-preview-wrap");
    delete el.dataset.fbFocusHidden;
    delete el.dataset.fbFocusPreview;

    const bar = el.querySelector(":scope > .fb-focus-preview-bar");
    if (bar) bar.remove();

    Array.from(el.children).forEach((child) => {
      child.classList.remove("fb-focus-hidden-el");
    });
  }

  function restoreAllElements() {
    document
      .querySelectorAll('[data-fb-focus-hidden="1"], [data-fb-focus-preview="1"]')
      .forEach(restoreElement);
  }

  // --- Tìm khung bài viết độc lập ---
  function isComposerNode(el) {
    if (!el) return false;
    return !!(
      el.querySelector('[contenteditable="true"]') &&
      !el.querySelector(POST_MENU_SELECTOR)
    );
  }

  function findPostCardFromAnchor(anchor) {
    let el = anchor;

    const closestArticle = anchor.closest('[role="article"]');
    if (closestArticle && closestArticle.parentElement?.closest('[role="article"]')) {
      return null;
    }

    for (let depth = 0; depth < 20 && el && el.parentElement; depth++) {
      if (
        el.hasAttribute("aria-posinset") ||
        (el.getAttribute("data-pagelet") || "").startsWith("FeedUnit_")
      ) {
        break;
      }

      const parent = el.parentElement;
      if (!parent || parent === document.body || parent === document.documentElement) {
        break;
      }

      const parentRole = parent.getAttribute("role");
      if (
        parentRole === "main" ||
        parentRole === "feed" ||
        parentRole === "navigation" ||
        parentRole === "complementary" ||
        parentRole === "banner"
      ) {
        break;
      }

      if (parent.querySelector('[role="feed"], [role="main"], [role="navigation"], [role="complementary"]')) {
        break;
      }

      if (parent.querySelectorAll(POST_MENU_SELECTOR).length >= 2) break;
      if (parent.querySelectorAll("[aria-posinset]").length >= 2) break;
      if (parent.querySelectorAll('[data-pagelet^="FeedUnit_"]').length >= 2) break;
      if (!isComposerNode(el) && isComposerNode(parent)) break;

      const elRect = el.getBoundingClientRect();
      const parentRect = parent.getBoundingClientRect();
      if (elRect.height >= 120 && elRect.width >= 300 && elRect.width <= 840 && parentRect.width > 900) {
        break;
      }

      el = parent;
    }

    if (!el || el === document.body) return null;
    if (el.querySelector('[role="feed"], [role="main"], [role="navigation"]')) return null;
    if (el.querySelectorAll(POST_MENU_SELECTOR).length > 1) return null;
    if (isComposerNode(el)) return null;

    const rect = el.getBoundingClientRect();
    if (rect.width < 260 || rect.width > 920 || rect.height < 80) return null;

    return el;
  }

  function getPostContainers() {
    const scope = document.querySelector('[role="main"]') || document.body;
    const rawSet = new Set();

    scope.querySelectorAll('[aria-posinset], [data-pagelet^="FeedUnit_"]').forEach((el) => {
      const rect = el.getBoundingClientRect();
      if (rect.height >= 60 && el.querySelectorAll(POST_MENU_SELECTOR).length <= 1) {
        rawSet.add(el);
      }
    });

    scope.querySelectorAll(POST_ANCHOR_SELECTOR).forEach((anchor) => {
      const card = findPostCardFromAnchor(anchor);
      if (card) rawSet.add(card);
    });

    const list = Array.from(rawSet);
    return list.filter((item) => !list.some((other) => other !== item && other.contains(item)));
  }

  // --- Xử lý khay Reels trên bảng tin ---
  function countDistinctReelIds(container) {
    const ids = new Set();
    container.querySelectorAll('a[href*="/reel/"]').forEach((a) => {
      const m = (a.getAttribute("href") || "").match(/\/reel\/(\d+)/);
      if (m) ids.add(m[1]);
    });
    return ids.size;
  }

  function findSingleTrayReelCard(link, trayContainer) {
    let el = link;
    while (el && el.parentElement && el.parentElement !== trayContainer) {
      const parentCount = countDistinctReelIds(el.parentElement);
      if (parentCount >= 2) {
        return el;
      }
      el = el.parentElement;
    }
    return link.closest('[role="listitem"]') || link.parentElement;
  }

  function extractReelCardMetadata(card) {
    const chunks = [];
    if (card.innerText) chunks.push(card.innerText);
    if (card.textContent) chunks.push(card.textContent);

    card.querySelectorAll("[aria-label], img[alt], [title]").forEach((node) => {
      const a = node.getAttribute("aria-label");
      const alt = node.getAttribute("alt");
      const title = node.getAttribute("title");
      if (a) chunks.push(a);
      if (alt) chunks.push(alt);
      if (title) chunks.push(title);
    });

    return stripDecoyFacebookText(normalizeText(chunks.join(" ")));
  }

  function scanReelsTrayCards(container) {
    const reelLinks = container.querySelectorAll('a[href*="/reel/"]');
    const seenCards = new Set();

    reelLinks.forEach((link) => {
      const card = findSingleTrayReelCard(link, container);
      if (!card || card === container || seenCards.has(card)) return;
      seenCards.add(card);

      if (card.dataset.fbFocusHidden === "1") return;

      const text = extractReelCardMetadata(card);
      if (!text) return;

      const match = matchTextAgainstRules(text, text);
      if (match.matched) {
        card.classList.add("fb-focus-hidden-el");
        card.dataset.fbFocusHidden = "1";
        if (!countedElements.has(card)) {
          countedElements.add(card);
          incrementStat("reel");
        }
      }
    });
  }

  function scanFeedPosts() {
    if (!config.enabled) return;

    const posts = getPostContainers();
    for (const post of posts) {
      if (post.dataset.fbFocusHidden === "1" || tempRevealed.has(post)) continue;

      // Nhận diện khay "Reels" ngang trên bảng tin
      if (countDistinctReelIds(post) >= 2) {
        if (config.hideReelsTrayOnFeed || config.hideAllSuggested) {
          applyHideToPost(
            post,
            { zone: "Reels đề xuất", keyword: "Khay Reels trên bảng tin" },
            "reel"
          );
          continue;
        }
        scanReelsTrayCards(post);
        continue;
      }

      const { headerText, fullText } = extractPostTexts(post);
      if (!fullText || fullText.length < 3) continue;

      const match = matchTextAgainstRules(headerText, fullText);
      if (match.matched) {
        applyHideToPost(post, match, "post");
      }
    }
  }

  // --- Xử lý trình xem Facebook Reels (/reel/... hoặc /reels/...) ---
  function isReelsPage() {
    return /^\/reels?(\/|$)/.test(location.pathname);
  }

  function showReelToast(message) {
    let toast = document.querySelector(".fb-focus-reel-overlay");
    if (!toast) {
      toast = document.createElement("div");
      toast.className = "fb-focus-reel-overlay";
      document.body.appendChild(toast);
    }
    toast.textContent = message;
    clearTimeout(toast._hideTimer);
    toast._hideTimer = setTimeout(() => {
      toast.remove();
    }, 2200);
  }

  function findActiveVideo() {
    const videos = Array.from(document.querySelectorAll("video"));
    const vh = window.innerHeight;
    const vw = window.innerWidth;

    let bestVideo = null;
    let bestScore = -1;

    for (const v of videos) {
      const rect = v.getBoundingClientRect();
      if (rect.width < 120 || rect.height < 120) continue;

      const visibleY = Math.max(0, Math.min(rect.bottom, vh) - Math.max(rect.top, 0));
      const visibleX = Math.max(0, Math.min(rect.right, vw) - Math.max(rect.left, 0));
      const area = visibleX * visibleY;

      if (area > bestScore) {
        bestScore = area;
        bestVideo = v;
      }
    }
    return bestVideo;
  }

  function findSingleReelSlide(video) {
    let el = video.parentElement;
    let candidate = video.parentElement;

    for (let depth = 0; depth < 14 && el && el !== document.body; depth++) {
      if (el.querySelectorAll("video").length > 1) {
        break;
      }
      const rect = el.getBoundingClientRect();
      if (rect.height <= window.innerHeight * 1.2) {
        candidate = el;
      }
      el = el.parentElement;
    }

    return candidate;
  }

  function goToNextReel() {
    const nextSelectors = [
      '[aria-label="Thẻ tiếp theo"]',
      '[aria-label="Next card"]',
      '[aria-label="Reel tiếp theo"]',
      '[aria-label="Next Reel"]',
      '[aria-label="Video tiếp theo"]',
      '[aria-label="Next video"]',
      '[aria-label="Tiếp theo"]',
      '[aria-label="Next"]'
    ];

    for (const sel of nextSelectors) {
      const btns = document.querySelectorAll(sel);
      for (const btn of btns) {
        const rect = btn.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          btn.click();
          return true;
        }
      }
    }

    const target =
      document.activeElement && document.activeElement !== document.body
        ? document.activeElement
        : document.body;

    const downOpts = {
      key: "ArrowDown",
      code: "ArrowDown",
      keyCode: 40,
      which: 40,
      bubbles: true,
      cancelable: true
    };

    target.dispatchEvent(new KeyboardEvent("keydown", downOpts));
    target.dispatchEvent(new KeyboardEvent("keyup", downOpts));
    return true;
  }

  function checkActiveReel() {
    if (!config.enabled || !isReelsPage()) return;

    const activeVideo = findActiveVideo();
    if (!activeVideo) return;

    const slide = findSingleReelSlide(activeVideo);
    if (!slide) return;

    const text = stripDecoyFacebookText(normalizeText(slide.innerText || slide.textContent || ""));
    if (!text) return;

    const match = matchTextAgainstRules(text, text);

    const isSuggestedReel =
      config.hideAllSuggested &&
      (location.pathname.startsWith("/reels") || isSuggestedContent(text));

    if (match.matched || isSuggestedReel) {
      activeVideo.muted = true;
      if (!activeVideo.paused) activeVideo.pause();

      const reelKey = location.pathname + "::" + text.slice(0, 80);
      if (!countedReelKeys.has(reelKey)) {
        countedReelKeys.add(reelKey);
        incrementStat("reel");
      }

      const reason = match.matched
        ? `${match.zone}: "${match.keyword}"`
        : "Reel đề xuất";

      if (config.autoSkipReels) {
        const now = Date.now();
        if (now - lastReelSkipAt > 850 && consecutiveReelSkips < 12) {
          lastReelSkipAt = now;
          consecutiveReelSkips += 1;
          showReelToast(`🛡️ Đang bỏ qua Reel (${reason})...`);
          goToNextReel();
        } else if (consecutiveReelSkips >= 12) {
          showReelToast("🛡️ Đã dừng tự động lướt sau 12 Reel liên tiếp bị lọc.");
        }
      } else {
        slide.style.opacity = "0.06";
        showReelToast(`🛡️ Đã ẩn Reel (${reason})`);
      }
    } else {
      consecutiveReelSkips = 0;
      if (slide.style.opacity === "0.06") {
        slide.style.opacity = "";
      }
    }
  }

  function scheduleScan() {
    if (scanTimer) clearTimeout(scanTimer);
    scanTimer = setTimeout(() => {
      if (isReelsPage()) {
        checkActiveReel();
      } else {
        scanFeedPosts();
      }
    }, 150);
  }

  function loadSettingsAndScan() {
    chrome.storage.local.get(DEFAULTS, (res) => {
      config = res;
      compileRules();
      restoreAllElements();

      if (config.enabled) {
        scheduleScan();
      }
    });
  }

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local") return;

    const onlyStatsChanged =
      Object.keys(changes).length === 1 && changes.stats !== undefined;
    if (onlyStatsChanged) {
      config.stats = changes.stats.newValue;
      return;
    }

    loadSettingsAndScan();
  });

  const observer = new MutationObserver(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      consecutiveReelSkips = 0;
    }
    scheduleScan();
  });

  observer.observe(document.documentElement, {
    childList: true,
    subtree: true
  });

  window.addEventListener("scroll", scheduleScan, { passive: true });

  setInterval(() => {
    if (!config.enabled) return;
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      consecutiveReelSkips = 0;
    }
    if (isReelsPage()) {
      checkActiveReel();
    }
  }, 450);

  loadSettingsAndScan();
})();