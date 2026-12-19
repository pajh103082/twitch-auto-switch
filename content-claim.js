// 在一般 Twitch 頁面（頻道直播頁等）上，即時偵測畫面上跳出的「領取掉寶獎勵」按鈕並自動點擊。
// 這是「即時攔截」層：抓的是你正在看的那個分頁上彈出的領取提示，不會額外開分頁、不會打斷觀看。
//
// 注意：頻道點數（忠誠點數）獎勵寶箱原本也是在這裡用 DOM 點擊處理，現在已經改由
// content-gql-claim.js 透過私有 API 直接領取。這裡刻意不再重複做 DOM 點擊，是因為兩條路徑
// 同時搶著領同一個獎勵，會導致其中一條路徑在獎勵已經被領走之後，再用同一個（已失效）的
// claim 資訊呼叫一次，Twitch 可能回傳看起來像成功、但其實沒有真的再發一次獎勵的回應，
// 造成「顯示已領取，但帳號其實沒多拿到點數」的假象。
(function () {
  const CHECK_INTERVAL_MS = 5000;
  let claimTexts = [
    "Claim",
    "Claim Drop Rewards",
    "領取",
    "领取",
    "获取",
    "立即領取",
    "立即领取",
    "马上领取",
    "Получить",
    "Забрать",
  ];
  const clickedElements = new WeakSet();

  function loadSettings() {
    chrome.storage.local.get("settings", (data) => {
      const settings = data && data.settings;
      if (settings && Array.isArray(settings.claimButtonTexts) && settings.claimButtonTexts.length > 0) {
        claimTexts = settings.claimButtonTexts;
      }
    });
  }
  loadSettings();
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.settings) loadSettings();
  });

  function isVisible(el) {
    return !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
  }

  // v1.2.0 省資源：只在「工具的管理分頁」上掃描（旗標由 content-keep-active-gate.js 寫入）。
  // 使用者自己另外開的 Twitch 分頁不跑這些定時掃描。
  function isManagedTab() {
    try {
      return sessionStorage.getItem("__atsKeepPlaying") === "1";
    } catch (e) {
      return false;
    }
  }

  // 按鈕文字通常很短；先用 textContent（不會觸發版面重算）快速過濾，長度明顯不像按鈕的直接跳過。
  // 以前對每個元素都先呼叫 innerText / getClientRects（兩者都會強迫瀏覽器重新排版），
  // 全頁幾千個元素、每秒好幾次，是長時間掛台越來越卡、越來越燙的主因之一。
  const MAX_BUTTON_TEXT_LENGTH = 40;

  function quickText(el) {
    const raw = el.textContent || "";
    if (raw.length > MAX_BUTTON_TEXT_LENGTH * 3) return null;
    const text = raw.trim();
    if (!text || text.length > MAX_BUTTON_TEXT_LENGTH) return null;
    return text;
  }

  // 為了避免誤點畫面上其他也叫「Claim」但跟掉寶無關的按鈕（例如 Prime Gaming），
  // 只有在按鈕的祖先元素 class / data 屬性看起來跟 "drop" 有關時才會點擊。
  function hasDropContext(el) {
    let node = el;
    for (let i = 0; i < 8 && node; i++) {
      const cls = typeof node.className === "string" ? node.className : "";
      const attrs = ["data-a-target", "data-test-selector", "aria-label", "id"]
        .map((name) => (node.getAttribute ? node.getAttribute(name) : null))
        .filter(Boolean)
        .join(" ");
      const combined = `${cls} ${attrs}`.toLowerCase();
      if (combined.includes("drop")) return true;
      node = node.parentElement;
    }
    return false;
  }

  function findClaimButtons() {
    // 順序：已點過 → 文字（便宜）→ 掉寶脈絡（便宜）→ 是否可見（會排版，放最後只對極少數候選做）
    const explicitButtons = Array.from(document.querySelectorAll('button, [role="button"]')).filter((el) => {
      if (clickedElements.has(el)) return false;
      const text = quickText(el);
      if (!text) return false;
      if (!claimTexts.some((t) => text === t || text.includes(t))) return false;
      if (!hasDropContext(el)) return false;
      return isVisible(el);
    });
    if (explicitButtons.length > 0) return explicitButtons;

    // 有些領取提示不是 <button>，而是卡片/浮層上的一段可點文字（沒有 button 語意標籤）。
    // 退而求其次：找完全符合文字、滑鼠移過去是手指游標的最內層元素，一樣呼叫 .click()
    // 讓事件往上冒泡觸發實際的點擊處理邏輯。
    const candidates = Array.from(document.querySelectorAll("div, span, a, p")).filter((el) => {
      if (clickedElements.has(el)) return false;
      const text = quickText(el);
      if (!text) return false;
      if (!claimTexts.some((t) => text === t)) return false;
      if (!hasDropContext(el)) return false;
      if (!isVisible(el)) return false;
      try {
        return getComputedStyle(el).cursor === "pointer";
      } catch (e) {
        return false;
      }
    });
    return candidates.filter((el) => !candidates.some((other) => other !== el && el.contains(other)));
  }

  function tryClaim() {
    if (!isManagedTab()) return;
    findClaimButtons().forEach((btn) => {
      clickedElements.add(btn);
      const text = (btn.innerText || btn.textContent || "").trim();
      try {
        btn.click();
        chrome.runtime.sendMessage({ type: "dropClaimed", source: "player", text });
      } catch (e) {
        // 分頁正在卸載等情況，忽略即可
      }
    });
  }

  // v1.2.0：移除原本掛在整個 document 上的 MutationObserver。Twitch 聊天室每來一則訊息就會
  // 觸發一次全頁掃描，熱門頻道每秒可能觸發數十次，是長時間掛台 CPU 越吃越重的主因。
  // 這條只是備援路徑（主要靠 content-gql-claim.js 的 API 領取），每 5 秒掃一次就夠了。
  setInterval(tryClaim, CHECK_INTERVAL_MS);
  setTimeout(tryClaim, 2000);
})();
