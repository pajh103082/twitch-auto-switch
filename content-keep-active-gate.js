// 控制 page-keep-active.js 的「保持前景」覆寫，以及其他 content scripts 的省資源開關。
// 跑在隔離環境，讀得到 chrome.*；MAIN world 的注入腳本讀不到 chrome.*，所以透過頁面的
// sessionStorage 旗標當橋樑傳遞開關狀態。
//
// v1.2.0 起改用 sessionStorage（每個分頁各自一份），而且只有「工具啟用中 + 這個分頁就是
// 工具的管理分頁」時才是 "1"。以前用 localStorage（整個 twitch.tv 網域所有分頁共用），
// 結果使用者自己另外開的每一個 Twitch 分頁也都被偽裝成前景、在背景持續解碼影片、被強制續播，
// 分頁一多 CPU / GPU / RAM 就會越吃越兇。
//
// 同一個旗標也給 content-player-watchdog.js、content-claim.js 判斷「我是不是管理分頁」，
// 不是管理分頁的話那些定時掃描就直接跳過，不浪費資源。
(function () {
  const FLAG_KEY = "__atsKeepPlaying";

  // 清掉舊版寫在 localStorage 的全網域旗標
  try {
    localStorage.removeItem(FLAG_KEY);
  } catch (e) {
    // 忽略
  }

  function apply(managed) {
    let changed = false;
    try {
      const next = managed ? "1" : "0";
      changed = sessionStorage.getItem(FLAG_KEY) !== next;
      sessionStorage.setItem(FLAG_KEY, next);
    } catch (e) {
      // 忽略
    }
    // 旗標改變時派發一次 visibilitychange，讓 Twitch 立刻依新的可見性狀態決定要不要暫停/續播
    if (changed) {
      try {
        document.dispatchEvent(new Event("visibilitychange"));
      } catch (e) {
        // 忽略
      }
    }
  }

  function refresh() {
    try {
      chrome.runtime.sendMessage({ type: "isManagedTab", pageLoadedAt: performance.timeOrigin }, (resp) => {
        if (chrome.runtime.lastError) return; // service worker 還沒醒或擴充功能重新載入中，下次再說
        apply(!!(resp && resp.managed));
      });
    } catch (e) {
      // 擴充功能被重新載入後舊的 content script 會失效，忽略即可
    }
  }

  refresh();
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.settings) refresh();
  });
  // 保險：管理分頁可能在別的時間點被指定（例如 background 接管這個分頁），每分鐘再確認一次
  setInterval(refresh, 60 * 1000);
})();
