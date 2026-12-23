(async () => {
  "use strict";

  const sequences = [
    {
      id: "FR1",
      directory: "./",
      prefix: "magnific_absolutely-no-fish-inside_4RrPSsX9Aa_1-",
      extension: ".webp",
      firstFrame: 1,
      digits: 4,
      frameCount: 118,
    },
    {
      id: "FR2",
      directory: "./fr2/",
      prefix: "magnific_a-rectangular-glass-aquarium-containing-exactly-three_6As2AV9iJO-",
      extension: ".webp",
      firstFrame: 1,
      digits: 4,
      frameCount: 118,
    },
    {
      id: "FR3",
      directory: "./fr3/",
      prefix: "magnific_image-1-starting-scene-one-golden-yellow-betta_5jtjsFQKxe-",
      extension: ".webp",
      firstFrame: 1,
      digits: 4,
      frameCount: 118,
    },
  ];

  const FRAME_ASSET_VERSION = "webp-q92";
  const CACHE_LIMIT = 3;
  const PREFETCH_AHEAD = 2;
  const TRANSITION_PREFETCH_AHEAD = 2;
  const TRANSITION_PREFETCH_DISTANCE = 12;
  const MAX_CONCURRENT_LOADS = 2;
  const FRAME_SCROLL_DISTANCE = 112;
  const HEADER_REVEAL_START_FRAME = 86;
  const SCENE_CAPTION_SEQUENCE = "FR2";
  const SCENE_CAPTION_FRAME = 84;
  const SCENE_CAPTION_FADE_IN_FRAMES = 4;
  const SCENE_CAPTION_POST_TARGET_HOLD_FRAMES = 25;
  const SCENE_CAPTION_FADE_OUT_FRAMES = 6;

  const sequenceRanges = [];
  let totalFrames = 0;

  for (const sequence of sequences) {
    if (sequence.frameCount <= 0) continue;
    sequenceRanges.push({
      sequence,
      start: totalFrames,
      end: totalFrames + sequence.frameCount - 1,
    });
    totalFrames += sequence.frameCount;
  }

  const cache = new Map();
  const requests = new Map();
  const queue = [];
  let activeLoads = 0;
  let currentIndex = 0;
  let direction = 1;
  let previousRequestedIndex = 0;
  let transitionFrameIndex = null;
  let retryCurrentFrame = false;
  let visibleImage = null;
  let sequenceTop = 0;
  let scrollableDistance = 0;
  let stageResizeObserver = null;
  let rafId = 0;
  let frameRenderCount = 0;
  let cacheHits = 0;
  let imageRequests = 0;
  let failedFrames = 0;
  let cacheHighWater = 0;
  let totalCommitMs = 0;
  let longestCommitMs = 0;
  let totalReadyMs = 0;
  let longestReadyMs = 0;
  let readyFrameCount = 0;
  let firstFrameLoadMs = null;
  const sourceDimensions = new Map();
  const startedAt = performance.now();

  const sequenceElement = document.querySelector(".sequence");
  const stage = document.querySelector(".stage");
  const frameNumber = document.querySelector("#frame-number");
  const frameSequence = document.querySelector("#frame-sequence");
  const loadStatus = document.querySelector("#load-status");
  const frameError = document.querySelector("#frame-error");
  const finalFrameHeader = document.querySelector(".final-frame-header");
  const sceneCaption = document.querySelector(".scene-caption");

  function resolveFrame(index) {
    for (const range of sequenceRanges) {
      if (index >= range.start && index <= range.end) {
        const localIndex = index - range.start;
        const frameNumber = range.sequence.firstFrame + localIndex;
        const paddedNumber = String(frameNumber).padStart(range.sequence.digits, "0");
        return {
          sequence: range.sequence,
          url: `${range.sequence.directory}${range.sequence.prefix}${paddedNumber}${range.sequence.extension}?v=${FRAME_ASSET_VERSION}`,
          localIndex,
          sequenceRange: range,
        };
      }
    }
    return null;
  }

  function updateReadout(index) {
    const frame = resolveFrame(index);
    if (!frame) return;
    frameNumber.textContent = `${String(frame.localIndex + 1).padStart(2, "0")} / ${String(frame.sequence.frameCount).padStart(2, "0")}`;
    frameSequence.textContent = frame.sequence.id;
  }

  function updateFinalFrameHeader(progress) {
    const range = sequenceRanges.find(({ sequence }) => sequence.id === "FR3");
    if (!range) return;

    const revealStartIndex = range.start + HEADER_REVEAL_START_FRAME - range.sequence.firstFrame;
    const revealEndIndex = range.end;
    const scrollFrame = progress * (totalFrames - 1);
    const revealProgress = Math.min(
      1,
      Math.max(0, (scrollFrame - revealStartIndex) / (revealEndIndex - revealStartIndex)),
    );
    const shouldRevealHeader = scrollFrame >= revealStartIndex;

    finalFrameHeader.hidden = !shouldRevealHeader;
    finalFrameHeader.style.opacity = String(revealProgress);
    finalFrameHeader.style.pointerEvents = revealProgress >= 0.85 ? "auto" : "none";
    finalFrameHeader.setAttribute("aria-hidden", String(revealProgress < 0.85));
  }

  function updateSceneCaption(progress) {
    const range = sequenceRanges.find(({ sequence }) => sequence.id === SCENE_CAPTION_SEQUENCE);
    if (!range) return;

    const targetIndex = range.start + SCENE_CAPTION_FRAME - range.sequence.firstFrame;
    const scrollFrame = progress * (totalFrames - 1);
    const frameProgress = scrollFrame - (targetIndex - 0.5);
    const fadeOutStart = 1 + SCENE_CAPTION_POST_TARGET_HOLD_FRAMES;
    const fadeOutEnd = fadeOutStart + SCENE_CAPTION_FADE_OUT_FRAMES;
    const fadeProgress = Math.min(1, Math.max(
      0,
      frameProgress < SCENE_CAPTION_FADE_IN_FRAMES
        ? frameProgress / SCENE_CAPTION_FADE_IN_FRAMES
        : frameProgress < fadeOutStart
          ? 1
          : (fadeOutEnd - frameProgress) / SCENE_CAPTION_FADE_OUT_FRAMES,
    ));
    const opacity = fadeProgress * fadeProgress * (3 - 2 * fadeProgress);

    sceneCaption.style.opacity = String(opacity);
    sceneCaption.setAttribute("aria-hidden", String(opacity === 0));
  }

  function trimCache() {
    while (cache.size > CACHE_LIMIT) {
      let candidate;
      for (const [index, image] of cache) {
        if (index !== currentIndex && index !== transitionFrameIndex && image !== visibleImage) {
          candidate = index;
          break;
        }
      }
      if (candidate === undefined) break;
      const image = cache.get(candidate);
      if (image !== visibleImage) image.remove();
      cache.delete(candidate);
    }
  }

  function commitFrame(index, image) {
    const started = performance.now();
    const previous = stage.querySelector(".frame");
    image.className = "frame";
    image.dataset.index = String(index);
    image.alt = `AQUESSIO aquarium animation, frame ${index + 1} of ${totalFrames}`;
    image.draggable = false;
    if (previous !== image) {
      if (previous) previous.remove();
      stage.append(image);
    }
    visibleImage = image;
    frameRenderCount += 1;
    const duration = performance.now() - started;
    totalCommitMs += duration;
    longestCommitMs = Math.max(longestCommitMs, duration);
    frameError.textContent = "";
    updateReadout(index);
    loadStatus.textContent = "AQUARIUM IN MOTION";
    trimCache();
  }

  function renderBestAvailable() {
    if (cache.has(currentIndex)) {
      const target = cache.get(currentIndex);
      if (target !== visibleImage) commitFrame(currentIndex, target);
      return;
    }

    let bestIndex = null;
    if (!visibleImage) {
      for (const index of cache.keys()) {
        if (bestIndex === null || Math.abs(index - currentIndex) < Math.abs(bestIndex - currentIndex)) {
          bestIndex = index;
        }
      }
    } else {
      const visibleIndex = Number(visibleImage.dataset.index);
      for (const index of cache.keys()) {
        const advancesTowardTarget = direction > 0
          ? index > visibleIndex && index < currentIndex
          : index < visibleIndex && index > currentIndex;
        if (advancesTowardTarget && (
          bestIndex === null ||
          Math.abs(index - currentIndex) < Math.abs(bestIndex - currentIndex)
        )) {
          bestIndex = index;
        }
      }
    }

    if (bestIndex !== null) commitFrame(bestIndex, cache.get(bestIndex));
  }

  function finishJob(job, image, error) {
    activeLoads -= 1;
    requests.delete(job.index);
    const readyMs = performance.now() - job.startedAt;
    const frame = resolveFrame(job.index);
    const dimensions = sourceDimensions.get(frame.sequence.id);

    if (!error && !dimensions) {
      sourceDimensions.set(frame.sequence.id, {
        width: image.naturalWidth,
        height: image.naturalHeight,
      });
    } else if (
      !error &&
      Math.abs(
        image.naturalWidth / image.naturalHeight - dimensions.width / dimensions.height,
      ) > 0.001
    ) {
      error = new Error(
        `Frame aspect ratio ${(image.naturalWidth / image.naturalHeight).toFixed(4)} does not match ${(dimensions.width / dimensions.height).toFixed(4)} for ${frame.sequence.id}.`,
      );
    }

    if (error) {
      failedFrames += 1;
      image?.remove();
      console.error(`Unable to load animation frame ${job.url}`, error);
      if (job.index === currentIndex) {
        frameError.textContent = "A frame could not be loaded. Scroll to retry.";
        retryCurrentFrame = true;
      }
    } else {
      readyFrameCount += 1;
      totalReadyMs += readyMs;
      longestReadyMs = Math.max(longestReadyMs, readyMs);
      cache.set(job.index, image);
      trimCache();
      cacheHighWater = Math.max(cacheHighWater, cache.size);
      renderBestAvailable();
      if (job.index === 0 && firstFrameLoadMs === null) {
        firstFrameLoadMs = performance.now() - startedAt;
      }
    }

    pumpQueue();
  }

  function pumpQueue() {
    queue.sort((a, b) => a.priority - b.priority);
    while (activeLoads < MAX_CONCURRENT_LOADS && queue.length > 0) {
      const job = queue.shift();
      if (requests.get(job.index) !== job) continue;
      activeLoads += 1;
      imageRequests += 1;
      job.startedAt = performance.now();
      const image = new Image();
      image.decoding = "async";
      image.fetchPriority = job.priority === 0 ? "high" : "low";
      job.image = image;
      image.onload = () => {
        image.decode().then(
          () => finishJob(job, image, null),
          (error) => finishJob(job, null, error),
        );
      };
      image.onerror = () => finishJob(job, null, new Error(`Request failed: ${job.url}`));
      image.src = job.url;
    }
  }

  function requestFrame(index, priority) {
    if (index < 0 || index >= totalFrames) return;
    if (cache.has(index)) {
      const image = cache.get(index);
      cache.delete(index);
      cache.set(index, image);
      cacheHits += 1;
      if (index === currentIndex && visibleImage !== image) commitFrame(index, image);
      return;
    }

    const existing = requests.get(index);
    if (existing) {
      existing.priority = Math.min(existing.priority, priority);
      if (existing.priority === 0 && existing.image) existing.image.fetchPriority = "high";
      pumpQueue();
      return;
    }

    const frame = resolveFrame(index);
    if (!frame) return;
    const job = { index, url: frame.url, priority, image: null };
    requests.set(index, job);
    queue.push(job);
    pumpQueue();
  }

  function scheduleWarmFrames() {
    const currentRange = sequenceRanges.find((range) => currentIndex >= range.start && currentIndex <= range.end);
    let nextSequenceFrame = null;
    const transitionPrefetchFrames = new Set();

    if (currentRange && direction > 0 && currentRange.end - currentIndex <= TRANSITION_PREFETCH_DISTANCE) {
      const nextRange = sequenceRanges.find((range) => range.start === currentRange.end + 1);
      if (nextRange) nextSequenceFrame = nextRange.start;
    } else if (currentRange && direction < 0 && currentIndex - currentRange.start <= TRANSITION_PREFETCH_DISTANCE) {
      const previousRange = sequenceRanges.find((range) => range.end === currentRange.start - 1);
      if (previousRange) nextSequenceFrame = previousRange.end;
    }

    transitionFrameIndex = nextSequenceFrame;
    const wanted = new Set([currentIndex]);
    const prefetchAhead = nextSequenceFrame === null ? PREFETCH_AHEAD : 1;
    for (let offset = 1; offset <= prefetchAhead; offset += 1) {
      const next = currentIndex + direction * offset;
      if (next >= 0 && next < totalFrames) wanted.add(next);
    }
    if (nextSequenceFrame !== null) {
      for (let offset = 0; offset < TRANSITION_PREFETCH_AHEAD; offset += 1) {
        const next = nextSequenceFrame + direction * offset;
        if (next >= 0 && next < totalFrames) {
          wanted.add(next);
          transitionPrefetchFrames.add(next);
        }
      }
    }

    for (const job of queue.slice()) {
      if (!wanted.has(job.index)) {
        requests.delete(job.index);
        queue.splice(queue.indexOf(job), 1);
      }
    }

    for (const index of wanted) {
      const priority = index === currentIndex ? 0 : transitionPrefetchFrames.has(index) ? 2 : 1;
      requestFrame(index, priority);
    }
    pumpQueue();
  }

  function renderFromScroll() {
    rafId = 0;
    const scrollY = window.scrollY;

    const progress = scrollableDistance > 0
      ? Math.min(1, Math.max(0, (scrollY - sequenceTop) / scrollableDistance))
      : 0;
    updateFinalFrameHeader(progress);
    updateSceneCaption(progress);
    const requestedIndex = Math.round(progress * (totalFrames - 1));

    if (requestedIndex === previousRequestedIndex && !retryCurrentFrame) return;
    if (requestedIndex !== previousRequestedIndex) {
      direction = requestedIndex > previousRequestedIndex ? 1 : -1;
      previousRequestedIndex = requestedIndex;
    }
    retryCurrentFrame = false;
    currentIndex = requestedIndex;
    renderBestAvailable();
    scheduleWarmFrames();
  }

  function onScroll() {
    if (rafId === 0) rafId = requestAnimationFrame(renderFromScroll);
  }

  function onResize() {
    sequenceTop = sequenceElement.getBoundingClientRect().top + window.scrollY;
    scrollableDistance = Math.max(0, sequenceElement.offsetHeight - stage.clientHeight);
    onScroll();
  }

  function getMetrics() {
    const memory = performance.memory;
    return {
      totalFrames,
      sequenceFrames: sequenceRanges.map((range) => ({
        id: range.sequence.id,
        frameCount: range.sequence.frameCount,
        dimensions: sourceDimensions.has(range.sequence.id)
          ? `${sourceDimensions.get(range.sequence.id).width}x${sourceDimensions.get(range.sequence.id).height}`
          : null,
      })),
      frameRenderCount,
      currentFrame: currentIndex + 1,
      visibleFrame: visibleImage ? Number(visibleImage.dataset.index) + 1 : null,
      direction: direction > 0 ? "forward" : "reverse",
      cacheSize: cache.size,
      cacheCapacity: CACHE_LIMIT,
      cacheHighWater,
      estimatedDecodedCacheBytes: [...cache.values()].reduce(
        (total, image) => total + image.naturalWidth * image.naturalHeight * 4,
        0,
      ),
      imageRequests,
      cacheHits,
      failedFrames,
      sourceDimensions: visibleImage ? `${visibleImage.naturalWidth}x${visibleImage.naturalHeight}` : null,
      firstFrameLoadMs,
      averageFrameReadyMs: readyFrameCount ? totalReadyMs / readyFrameCount : 0,
      longestFrameReadyMs: longestReadyMs,
      averageCommitMs: frameRenderCount ? totalCommitMs / frameRenderCount : 0,
      longestCommitMs,
      jsHeapUsedBytes: memory?.usedJSHeapSize ?? null,
      note: "Decoded-cache memory is estimated from image dimensions; browser/GPU memory is not exposed.",
    };
  }

  if (totalFrames === 0) {
    loadStatus.textContent = "NO FRAMES CONFIGURED";
    throw new Error("Configure at least one non-empty animation sequence.");
  }

  sequenceElement.style.height = `calc(var(--viewport-height) + ${(totalFrames - 1) * FRAME_SCROLL_DISTANCE}px)`;
  updateReadout(0);

  window.aquessioAnimation = Object.freeze({ getMetrics });
  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", onResize, { passive: true });
  window.addEventListener("orientationchange", onResize, { passive: true });
  window.visualViewport?.addEventListener("resize", onResize, { passive: true });
  if ("ResizeObserver" in window) {
    stageResizeObserver = new ResizeObserver(onResize);
    stageResizeObserver.observe(stage);
  }
  onResize();
  requestFrame(0, 0);
  scheduleWarmFrames();
  onScroll();
})();
