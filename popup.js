const contentEl = document.getElementById("content");
let activeTabId = null;

function showError(msg) {
  contentEl.innerHTML = `<div class="status error">${msg}</div>`;
}

function getExtension(item) {
  if (item.type === "video") return ".mp4";
  if (item.url && item.url.includes(".webp")) return ".webp";
  return ".jpg";
}

function downloadFile(url, filename) {
  return chrome.runtime.sendMessage({
    action: "download",
    url,
    filename,
  });
}

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  if (!tab || !tab.url || !tab.url.includes("instagram.com")) {
    showError("Navigate to an Instagram post first");
    return;
  }

  activeTabId = tab.id;

  try {
    const response = await chrome.tabs.sendMessage(tab.id, { action: "extractMedia" });

    if (!response || response.error) {
      showError(response?.error || "Could not extract media. Try refreshing the page.");
      return;
    }

    renderMedia(response.media, response.source);
  } catch (e) {
    showError(`Connection error: ${e.message}`);
  }
}

function renderMedia(mediaList, source) {
  if (!mediaList || mediaList.length === 0) {
    showError("No media found in this post");
    return;
  }

  let html = "";

  if (mediaList.length > 1) {
    html += `<button class="btn btn-download-all" id="downloadAll">Download All (${mediaList.length})</button>`;
  }

  html += '<div class="media-list">';
  mediaList.forEach((item, i) => {
    const isVideo = item.type === "video";
    const thumbHtml = isVideo
      ? `<div class="media-thumb" style="display:flex;align-items:center;justify-content:center;font-size:24px;">&#9654;</div>`
      : `<img class="media-thumb" src="${item.url}" />`;

    let label = item.type;
    if (isVideo && item.dashOnly) label = "video (no audio)";

    html += `
      <div class="media-item">
        ${thumbHtml}
        <div class="media-info">
          <div class="media-type ${item.type}">${label}</div>
          <div class="media-index">${item.shortcode} - ${i + 1}</div>
        </div>
        <button class="btn" data-index="${i}">Download</button>
      </div>`;
  });
  html += "</div>";

  contentEl.innerHTML = html;

  contentEl.querySelectorAll("button[data-index]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const idx = parseInt(btn.dataset.index);
      const item = mediaList[idx];
      const ext = getExtension(item);
      const filename = `${item.shortcode}_${idx + 1}${ext}`;
      btn.disabled = true;
      btn.textContent = "...";
      try {
        const result = await downloadFile(item.url, filename);
        if (result?.success) {
          btn.textContent = "Done";
        } else {
          btn.textContent = "Error";
          btn.disabled = false;
          showError(`Download failed: ${result?.error || "unknown error"}`);
        }
      } catch (e) {
        btn.textContent = "Error";
        btn.disabled = false;
        showError(`Download error: ${e.message}`);
      }
    });
  });

  const downloadAllBtn = document.getElementById("downloadAll");
  if (downloadAllBtn) {
    downloadAllBtn.addEventListener("click", async () => {
      downloadAllBtn.disabled = true;
      downloadAllBtn.textContent = "Downloading...";
      for (let i = 0; i < mediaList.length; i++) {
        const item = mediaList[i];
        const ext = getExtension(item);
        const filename = `${item.shortcode}_${i + 1}${ext}`;
        try { await downloadFile(item.url, filename); } catch {}
        await new Promise((r) => setTimeout(r, 500));
      }
      downloadAllBtn.textContent = "All downloaded!";
    });
  }
}

init();
