// Content script: extracts media URLs from Instagram posts

// Try to get progressive video URL via Instagram's GraphQL API (requires logged-in session)
async function fetchMediaFromAPI(shortcode) {
  const csrfToken = document.cookie.match(/csrftoken=([^;]+)/)?.[1] || "";

  // Try the web graphql endpoint
  const docId = "8845758582119845"; // ReelPageQuery
  const variables = JSON.stringify({
    shortcode,
    fetch_tagged_user_count: null,
    hoisted_comment_id: null,
    hoisted_reply_id: null,
  });

  try {
    const resp = await fetch("/graphql/query", {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "x-csrftoken": csrfToken,
        "x-ig-app-id": "936619743392459",
        "x-requested-with": "XMLHttpRequest",
      },
      body: `variables=${encodeURIComponent(variables)}&doc_id=${docId}`,
      credentials: "include",
    });

    if (!resp.ok) return null;

    const data = await resp.json();
    const media =
      data?.data?.xdt_shortcode_media ||
      data?.data?.shortcode_media;
    if (!media) return null;

    const results = [];

    if (media.edge_sidecar_to_children) {
      // Carousel
      for (const edge of media.edge_sidecar_to_children.edges) {
        const node = edge.node;
        if (node.is_video && node.video_url) {
          results.push({ type: "video", url: node.video_url, shortcode });
        } else if (node.display_url) {
          results.push({ type: "image", url: node.display_url, shortcode });
        }
      }
    } else if (media.is_video && media.video_url) {
      results.push({ type: "video", url: media.video_url, shortcode });
    } else if (media.display_url) {
      results.push({ type: "image", url: media.display_url, shortcode });
    }

    return results.length > 0 ? results : null;
  } catch {
    return null;
  }
}

function getPerformanceVideoStreams() {
  const perfEntries = performance.getEntriesByType("resource");
  const streams = new Map();

  perfEntries.forEach((entry) => {
    if (!entry.name.includes(".mp4") || !entry.name.includes("cdninstagram.com")) return;
    const baseUrl = entry.name.replace(/&bytestart=\d+&byteend=\d+/, "");
    let bitrate = 0;
    let encodeTag = "";
    try {
      const efgMatch = entry.name.match(/efg=([^&]+)/);
      if (efgMatch) {
        const efgData = JSON.parse(atob(decodeURIComponent(efgMatch[1])));
        bitrate = efgData.bitrate || 0;
        encodeTag = efgData.vencode_tag || "";
      }
    } catch {}
    if (!streams.has(encodeTag)) {
      streams.set(encodeTag, { url: baseUrl, bitrate, encodeTag });
    }
  });

  return [...streams.values()];
}

function extractFromDOM(shortcode) {
  const media = [];

  // Fallback: get DASH streams from performance entries
  const streams = getPerformanceVideoStreams();
  const videoStreams = streams.filter((s) => !s.encodeTag.includes("audio")).sort((a, b) => b.bitrate - a.bitrate);

  if (videoStreams.length > 0) {
    // Download video-only (DASH segment - may lack audio)
    media.push({ type: "video", url: videoStreams[0].url, shortcode, dashOnly: true });
  }

  // Images
  const container = document.querySelector("article") || document.querySelector("div[role='dialog']") || document.body;
  container.querySelectorAll("img").forEach((img) => {
    const src = img.src;
    if (
      src &&
      (src.includes("cdninstagram.com") || src.includes("fbcdn.net")) &&
      img.naturalWidth > 200 &&
      !src.includes("s150x150") &&
      !/\/s(44|64|100|150)x\d+\//.test(src) &&
      !media.some((m) => m.url === src)
    ) {
      let bestSrc = src;
      const srcset = img.getAttribute("srcset");
      if (srcset) {
        const candidates = srcset.split(",").map((s) => {
          const parts = s.trim().split(/\s+/);
          return { url: parts[0], width: parseInt(parts[1]) || 0 };
        });
        candidates.sort((a, b) => b.width - a.width);
        if (candidates[0]?.url) bestSrc = candidates[0].url;
      }
      media.push({ url: bestSrc, type: "image", shortcode });
    }
  });

  // og:image fallback
  if (media.length === 0) {
    const ogImage = document.querySelector('meta[property="og:image"]');
    if (ogImage?.content) media.push({ url: ogImage.content, type: "image", shortcode });
  }

  return media;
}

async function extractAllMedia() {
  const url = window.location.href;
  const isPostPage = /instagram\.com\/(?:[^/]+\/)?(?:p|reel|tv)\//i.test(url);
  if (!isPostPage) {
    return { media: [], error: `Not on an Instagram post page. URL: ${url}` };
  }

  const shortcodeMatch = url.match(/\/(?:p|reel|tv)\/([^/?]+)/);
  const shortcode = shortcodeMatch ? shortcodeMatch[1] : "post";
  const debugInfo = { shortcode, url, loggedIn: document.cookie.includes("sessionid") };

  // Strategy 1: Try API (returns progressive H264 video with audio)
  let apiError = null;
  try {
    const apiMedia = await fetchMediaFromAPI(shortcode);
    if (apiMedia && apiMedia.length > 0) {
      return { media: apiMedia, error: null, source: "api" };
    }
    apiError = "API returned no media";
  } catch (e) {
    apiError = e.message;
  }

  // Strategy 2: Extract from DOM/performance entries
  const domMedia = extractFromDOM(shortcode);

  const error = domMedia.length === 0
    ? `No media found. API: ${apiError}. Debug: ${JSON.stringify(debugInfo)}. Play the video first, then retry.`
    : null;

  return { media: domMedia, error, source: "dom" };
}

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "extractMedia") {
    extractAllMedia().then(sendResponse);
    return true;
  }
});
