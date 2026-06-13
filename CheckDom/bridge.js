// ============================================================
// BRIDGE.JS - Chạy trong ISOLATED WORLD (Content Script)
// Lắng nghe postMessage từ injected.js và chuyển tiếp về background.js
// ============================================================

window.addEventListener("message", (event) => {
  // Chỉ nhận message từ chính trang web hiện tại
  if (event.source !== window) return;

  const msg = event.data;
  if (msg && msg.type === "FB_POST_MUTATION_CAPTURED") {
    chrome.runtime.sendMessage({
      type: "SAVE_POST_MUTATION_SCHEMA",
      docId: msg.docId,
      variables: msg.variables
    }).catch(() => {});
  }
});
