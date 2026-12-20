// 在頁面載入初期，就把 Twitch 的「成人／敏感內容」警告和幾個新手引導彈窗的 localStorage
// 旗標預先設成「已同意／已關閉」，讓這些門檻盡量不要跳出來擋住播放器、需要手動點擊。
//
// content script 跑在隔離環境，但 localStorage 是依網域共用的——這裡寫入的旗標，Twitch 自己
// 頁面上的程式讀得到，所以能有效地預先同意。跑在 document_start 是為了趕在 Twitch 判斷要不要
// 顯示門檻之前就把旗標設好。
//
// 註：新版 Twitch 針對特定「內容分級」標籤（暴力、性暗示等）的門檻，不一定吃這個舊旗標；
// 那種情況由 content-player-watchdog.js 自動點掉覆蓋層的「開始觀看」按鈕當作補強。
(function () {
  const prefs = {
    mature: "true", // 成人內容警告：預先同意
    channelPointsOnboardingDismissed: "true",
    powerUpsFtueDismissed: "true",
  };
  for (const key in prefs) {
    try {
      localStorage.setItem(key, prefs[key]);
    } catch (e) {
      // 某些情況下讀不到 localStorage，忽略即可
    }
  }
})();

// v1.2.0 省資源模式：管理分頁強制用最低畫質（160p）播放。
// 掉寶／觀看時數／頻道點數跟畫質無關，但 1080p60 長時間解碼會一直吃 CPU / GPU、讓電腦發燙。
// Twitch 播放器初始化時會讀 localStorage 的 "video-quality"。因為 localStorage 是整個 twitch.tv
// 共用的，這裡設好之後等播放器起來（約 20 秒）就把使用者原本的畫質設定還回去，
// 避免影響使用者自己在其他分頁看台時的畫質。
//
// v1.2.1：使用者在管理分頁自己把畫質調高時（content-player-watchdog.js 偵測到後會在
// sessionStorage 記下當時的頻道），之後「同一個頻道」重新載入就不再強制 160p，
// 等工具切到別的頻道才恢復最低畫質。
(function () {
  const QUALITY_KEY = "video-quality";
  const LOW_QUALITY = JSON.stringify({ default: "160p30" });
  const ORIG_KEY = "__atsOrigVideoQuality";
  const RESTORE_AFTER_MS = 20 * 1000;

  let managed = false;
  try {
    managed = sessionStorage.getItem("__atsKeepPlaying") === "1";
  } catch (e) {
    return;
  }
  if (!managed) return;

  const USER_QUALITY_KEY = "__atsUserQualityChannel";
  const FORCED_KEY = "__atsForcedLow";
  const channel = ((location.pathname.split("/")[1] || "") + "").toLowerCase();
  try {
    sessionStorage.removeItem(FORCED_KEY);
    const keptFor = sessionStorage.getItem(USER_QUALITY_KEY);
    if (keptFor) {
      if (keptFor === channel) return; // 同一個頻道：沿用使用者自己選的畫質
      sessionStorage.removeItem(USER_QUALITY_KEY); // 換頻道了：恢復省資源模式
    }
  } catch (e) {
    return;
  }

  chrome.storage.local.get("settings", (data) => {
    const settings = (data && data.settings) || {};
    if (settings.lowQualityMode === false) return;
    try {
      const current = localStorage.getItem(QUALITY_KEY);
      if (current !== LOW_QUALITY) {
        sessionStorage.setItem(ORIG_KEY, current === null ? "" : current);
      }
      localStorage.setItem(QUALITY_KEY, LOW_QUALITY);
      sessionStorage.setItem(FORCED_KEY, "1");
      setTimeout(() => {
        try {
          // 期間使用者若在別的分頁自己改了畫質，就不要蓋掉
          if (localStorage.getItem(QUALITY_KEY) !== LOW_QUALITY) return;
          const orig = sessionStorage.getItem(ORIG_KEY);
          if (orig === null) return;
          if (orig === "") localStorage.removeItem(QUALITY_KEY);
          else localStorage.setItem(QUALITY_KEY, orig);
        } catch (e) {
          // 忽略
        }
      }, RESTORE_AFTER_MS);
    } catch (e) {
      // 讀寫不到 localStorage，忽略即可
    }
  });
})();
