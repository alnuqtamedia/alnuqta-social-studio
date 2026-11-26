# Production recovery — 26 November 2026

## Confirmed causes

Live logs showed repeated 429 responses from the media-search and planner functions during one production attempt. The studio editor-media path reviewed each scene separately, sometimes continuing multiple review rounds after a sufficient shot was accepted. It bypassed the older automatic download/cache path and used a six-second remote decoding deadline. Iraq-specific selection started with stills even for video requests. Commons search omitted source descriptions needed by the local evidence filter, and supported stills only.

## Changes

- Coalesce editor reviews into three-scene groups and stop after one accepted shot per editor scene. Keep stricter original-identity checks for named politicians, with scene headings taking priority over secondary mentions.
- Cache/coalesce identical searches for ten minutes in the current production session. Respect HTTP 429 and Retry-After across subsequent scenes; no immediate retry storm. Existing origin checks, JWT verification and hourly limits remain intact.
- Prefer matching real video before the still fallback for named subjects; allow unrestricted orientation for scarce editorial footage. Add public-domain/CC0 Commons video search, poster validation and source titles/descriptions. No invented event evidence or paid provider is introduced.
- Download accepted media before scene attachment (bounded streaming, 50 MB per file, 25-second deadline), decode the local blob, and include its bytes in existing project checkpoints. Automatic downloads remain automatic, never become manual editor choices on a changed topic. Broken/oversize sources stay missing rather than falsely ready.
- Allow up to twenty seconds and a bounded retry for remote decoding. Keep uploaded editor choices and completed scenes.
- Load the original bundled newsroom logo for the production renderer, preserving custom uploaded branding.
- Bump the browser build and changed module versions.

## Validation

`npm test` passed, including new regressions for nine-scene/three-group reviews, stopping redundant reviews, quota cooldown, named-subject disambiguation, Commons motion footage, and downloading before decode. The static build passed bundle inspection. Existing narration, music ducking, motion graphics, cancellation, checkpoints and editorial safeguards remain covered.

Live media and complete browser production are checked separately after deployment. Fixture tests alone do not establish provider availability, speech quality, exact subtitle timing or complete event coverage. Free provider limits still apply; this change does not promise unlimited production or guarantee footage of every named current event.

## Live acceptance and export correction

The deployed studio generated three real stock-video scenes, all downloaded as local blobs and decoded (readyState 4), with zero missing scenes. Gemini generated 45.45 seconds of narration. The actual studio export mixed the documentary music bed and six effects. Its local MP4 finalizer produced 45.47 seconds and passed both track checks.

This run also exposed an encoder-drain bug: only the audio track was stopped while the video track continued during the 1.2-second drain. Both capture tracks now stop at the same boundary. WebM captures or recorder timing drift are automatically passed through the existing local MP4 finalizer after capture cleanup, preserving the fresh complete narration/music/effects mix and target checks. No playback-rate adjustment or audio truncation is added.

Browser CI additionally exposed that the editor-media early return bypassed scene-geography initialization; that initialization now runs before either media path. The original local regression suite and static bundle inspection passed after these changes. The live test is a production-technology demo, not a publishable news bulletin.

## Compatibility follow-up

Neutral detail footage for Iraqi reports is now submitted to relevance review instead of being rejected solely because the stock URL lacks the word Iraq. Named people, flags, parliaments, original documents and specific events retain their separate identity/source checks. Photo scenes prefer photos. The original exact-document/reference/reframing path is retained for source-bound reports, with explicit editor choices authoritative in either path. Browser library tests now select uploaded files explicitly; silently reusing an old library is intentionally not restored. Editable preview gaps remain distinct from confirmed event evidence.
