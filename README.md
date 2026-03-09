# Instagram Post Downloader - Chrome Extension

Chrome extension (Manifest V3) that downloads images and videos from Instagram posts, reels, and IGTV.

## Project Structure

```
instagram-downloader-extension/
  manifest.json     # Extension config (Manifest V3)
  content.js        # Injected into Instagram pages - extracts media URLs
  background.js     # Service worker - handles chrome.downloads API
  popup.html        # Extension popup UI (360px wide)
  popup.js          # Popup logic - orchestrates extraction + download
  icons/
    icon48.png      # Toolbar icon
    icon128.png     # Extension page icon
```

## Architecture

### Data Flow

```
[popup.js]  --sendMessage("extractMedia")--> [content.js]  (extracts URLs)
[popup.js]  <--response{media[]}------------ [content.js]
[popup.js]  --sendMessage("download")------> [background.js] (chrome.downloads.download)
```

1. User clicks extension icon -> `popup.js` runs `init()`
2. Popup sends `extractMedia` message to `content.js` via `chrome.tabs.sendMessage`
3. Content script tries two strategies (see below), returns `{ media, error, source }`
4. Popup renders the media list with download buttons
5. On download click, popup sends `download` message to `background.js` via `chrome.runtime.sendMessage`
6. Background script uses `chrome.downloads.download()` with the CDN URL

### Media Extraction Strategies (content.js)

**Strategy 1 - GraphQL API (preferred):**
- Calls Instagram's internal GraphQL endpoint (`/graphql/query`) with `doc_id=8845758582119845`
- Requires the user to be **logged in** (uses `csrftoken` cookie + session cookies)
- Returns **progressive MP4** URLs (H264 video + AAC audio combined) - compatible with all players
- Handles carousels via `edge_sidecar_to_children`
- Response paths: `data.xdt_shortcode_media` or `data.shortcode_media`

**Strategy 2 - DOM/Performance API (fallback):**
- Reads `performance.getEntriesByType("resource")` to find `.mp4` CDN URLs
- Instagram uses **DASH streaming** (video and audio in separate tracks)
- Parses the `efg` URL parameter (base64-encoded JSON) to extract `bitrate` and `vencode_tag`
- Selects highest bitrate video stream, filters out audio-only tracks (`vencode_tag.includes("audio")` or `bitrate < 80000`)
- Falls back to `<img>` elements for images (filters by `naturalWidth > 200`, excludes profile pics)
- Last resort: `<meta property="og:image">` tag
- **Limitation**: Downloaded video is DASH segment only (VP9 codec, no audio). Marked as `dashOnly: true`

### Downloads (background.js)

Uses `chrome.downloads.download()` which downloads using the browser's full context (cookies, session) - avoids CORS/fetch issues that content scripts have with CDN URLs.

## URL Pattern Detection

Regex: `/instagram\.com\/(?:[^/]+\/)?(?:p|reel|tv)\//i`

Supported URL formats:
- `instagram.com/p/SHORTCODE/`
- `instagram.com/reel/SHORTCODE/`
- `instagram.com/tv/SHORTCODE/`
- `instagram.com/USERNAME/p/SHORTCODE/`
- `instagram.com/USERNAME/reel/SHORTCODE/`
- `instagram.com/USERNAME/tv/SHORTCODE/`

Shortcode extraction: `/\/(?:p|reel|tv)\/([^/?]+)/`

## Permissions

| Permission | Why |
|---|---|
| `activeTab` | Access the current Instagram tab to inject/communicate with content script |
| `downloads` | Trigger file downloads via `chrome.downloads` API |
| `https://www.instagram.com/*` | Content script injection + API calls |
| `https://*.cdninstagram.com/*` | Download media from Instagram's CDN |
| `https://*.fbcdn.net/*` | Download media from Facebook's CDN (some Instagram assets) |

## Installation (Developer Mode)

1. Open `chrome://extensions/`
2. Enable "Developer mode" (top-right toggle)
3. Click "Load unpacked" and select this directory
4. Navigate to an Instagram post and click the extension icon

**Important**: After reloading the extension, you must **refresh the Instagram tab** (Cmd+R / F5) for the content script to re-inject.

## Current Status & Known Issues

### Working
- Post/reel/IGTV URL detection (including `/username/reel/` format)
- Image extraction from posts (highest resolution via `srcset`)
- Carousel navigation for image posts
- Error messages displayed in popup with debug info
- Download via `chrome.downloads` API

### Not Yet Verified / In Progress
- **GraphQL API video download**: The `doc_id` (`8845758582119845`) may need updating if Instagram changes their API. This is the primary strategy for getting playable video files (progressive MP4 with audio).
- **DASH fallback video playback**: When the API strategy fails, downloaded videos are VP9 DASH segments without audio. QuickTime cannot play these. VLC can.

### Known Issues
- **`doc_id` fragility**: Instagram's internal GraphQL `doc_id` values change periodically. If Strategy 1 stops working, you need to intercept a real request to `/graphql/query` in DevTools Network tab, find a request that returns `video_url`, and update the `doc_id` in `content.js:8`.
- **Carousel + video**: The DOM fallback carousel navigation (`button[aria-label="Next"]`) depends on locale. Currently supports: English ("Next"), Spanish ("Siguiente"), German ("Weiter"). Add more in the `nextBtnSelector` variable in `content.js`.
- **Not logged in**: Strategy 1 (API) requires an active Instagram session. Without `sessionid` cookie, it will fail and fall back to Strategy 2.
- **VP9 + QuickTime**: macOS QuickTime Player cannot play VP9-encoded video. The DASH fallback downloads VP9 segments. Solutions: use VLC, or ensure Strategy 1 works (returns H264).

## Debugging

### Inspect the popup
Right-click the extension icon -> "Inspect Popup" to open DevTools for the popup.

### Inspect the content script
Open DevTools on the Instagram tab (F12). The content script logs are in the Console. You can also run extraction functions manually:

```js
// In the Instagram tab console:
// (content script functions are in the page's extension context)
chrome.runtime.sendMessage({action: "extractMedia"}, console.log)
```

### Test GraphQL API manually
In the Instagram tab console (must be logged in):

```js
fetch("/graphql/query", {
  method: "POST",
  headers: {
    "content-type": "application/x-www-form-urlencoded",
    "x-csrftoken": document.cookie.match(/csrftoken=([^;]+)/)[1],
    "x-ig-app-id": "936619743392459",
    "x-requested-with": "XMLHttpRequest",
  },
  body: "variables=%7B%22shortcode%22%3A%22SHORTCODE_HERE%22%7D&doc_id=8845758582119845",
  credentials: "include",
}).then(r => r.json()).then(console.log)
```

Look for `data.xdt_shortcode_media.video_url` in the response.

### Chrome remote debugging
To inspect from an external tool (e.g., Claude Code MCP):

```bash
/Applications/Google\ Chrome.app/Contents/MacOS/Google\ Chrome --remote-debugging-port=9222
```

## How Instagram Serves Video (as of March 2026)

Instagram uses **DASH (Dynamic Adaptive Streaming over HTTP)**:

- Video and audio are **separate streams** fetched independently
- Each stream comes in multiple quality levels (360p, 540p, 720p, 1080p for video)
- Video codec: **VP9** (`vp09.00.50.08`)
- Audio codec: **AAC** (`mp4a.40.2`) via HE-AAC
- Chunks are fetched with `bytestart`/`byteend` URL parameters
- Stream metadata is embedded in the URL's `efg` parameter (base64-encoded JSON containing `vencode_tag`, `bitrate`, `duration_s`, etc.)

The **GraphQL API** returns a **progressive download URL** (`video_url`) which is a standard H264+AAC MP4 file - this is what the extension prefers.

## Future Improvements

- [ ] Verify and fix GraphQL API strategy end-to-end (update `doc_id` if needed)
- [ ] Add audio track merging for DASH fallback (ffmpeg.wasm or similar)
- [ ] Support Stories download
- [ ] Add quality selector (let user pick resolution)
- [ ] Batch download from profile pages
- [ ] Auto-detect and update `doc_id` by intercepting network requests via `webRequest` API
- [ ] i18n for carousel "Next" button detection (or use a non-locale-dependent selector)
