# Automatic branded Reel covers

Build: 20261127-reel-cover-r1.

A successful current video preview/MP4 finalization produces a separate 1080×1920 JPG cover. The background is extracted from the finished local video at a point inside the first ready media scene. Its title comes from the active project, with the original/custom newsroom logo, saved handle, website, and platform names in a fixed navy/red layout. The editor can change the title and frame time, then refresh/download. This does not alter or prepend the video.

The cover section also supports JPEG/PNG/WebP uploads (10MB maximum). A complete design is fitted without adding branding or cropping. A background image can instead use the fixed title/identity template. Resetting or invalidating a video clears its old cover. Cover images and overrides currently belong to the current browser session; download the JPG to keep it.

Gemini background generation is explicit button-only, using the existing server-side `gemini-image` route; no client key, new paid fallback, billing change, or automatic image request. The server receives the project title and a bounded narration context, and the browser overlays exact Arabic type and branding. Conceptual image guidance avoids invented documentary events. A failed generation preserves the current image/download. The live endpoint on 27 November returned 502 / too_many_requests: image model Free Tier daily limit 0. The option is wired but image generation cannot currently succeed on that quota. Upload and frame modes work independently of Gemini.

Validation: npm test including reel-cover lifecycle regression; browser inspection of mounted controls and empty-video handling. Mocked tests cover frame extraction, actual branding, intact complete-upload mode, template-background mode, invalidation after edits, download, failed Gemini preservation and reset URL cleanup. Live Gemini probe reported the quota limit above.
