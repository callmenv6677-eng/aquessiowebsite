# AQUESSIO

A dependency-free, scroll-driven aquarium animation using WebP renditions of the original FR1–FR3 frames.

## Run locally

Serve this folder over HTTP (for example, `python -m http.server 8000`) and open `http://localhost:8000`. Opening `index.html` directly may prevent the browser from loading image resources consistently.

## Animation sequences

FR1, FR2, and FR3 each contain 118 zero-padded WebP frames. FR1 is at the project root, FR2 is in `./fr2/`, and FR3 is in `./fr3/`; frame names and numeric ordering match the source sequences. Frame 0001 of FR2 follows the final FR1 frame, and frame 0001 of FR3 follows the final FR2 frame as one continuous scroll timeline.

All 354 frames are encoded as WebP at quality 92 without resizing or changing the source dimensions. The source animation JPEG files were removed after every converted frame was decoded and verified against its original dimensions and metadata. All sequences share one continuous scroll timeline, and frame dimensions are validated per sequence.

The sentence “Where the beauty of aquatic life comes alive.” follows FR2 frame 0084 (overall frame 202 of 354): it fades in over four frame steps, stays fully visible through the next 25 frames, then fades out over the following six frames. Opacity is tied to scroll progress and reverses naturally when scrolling upward.

## Footer

The footer follows the animation in normal document flow with a solid deep-teal background. The supplied AQUESSIO logo and navigation fade in with scroll progress from FR3 frame 0086 through frame 0118; the source frames remain unchanged.

## Loading and diagnostics

The loader decodes frames on demand, prioritizes the current scroll direction, keeps a three-frame decoded cache, and retains the last visible frame while a requested frame is loading. It schedules scroll work with `requestAnimationFrame`. Vercel gives WebP sequence assets a one-year immutable cache policy; the sequence ID in each frame path must change if that sequence is replaced. In the browser console, `window.aquessioAnimation.getMetrics()` reports frame counts, cache usage, requests, failures, initial frame load time, frame commit timings, and JavaScript heap use where Chromium exposes it. The decoded-cache byte figure is an estimate; browser and GPU image memory are not directly exposed by web APIs.
