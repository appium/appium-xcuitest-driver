/** The properties that the calibration overlay keeps on `window` between scripts. */
type CalibrationWindow = Window & {
  __appiumCalibrationOverlay?: HTMLIFrameElement;
  __appiumCalibrationTaps?: {x: number; y: number}[];
  __appiumCalibrationFocusGuard?: (event: Event) => void;
};

export type FrameChainOffset = {crossOrigin: true} | {crossOrigin: false; offsetX: number; offsetY: number};

/**
 * Injects a temporary, full-viewport, click-capturing overlay into the current DOM, so calibration
 * is fitted against the page's actual chrome/scroll/orientation state without navigating away.
 *
 * The overlay is a same-origin, srcless iframe: clicks inside its content document never reach the
 * event path of the page under test, so none of the page's listeners can observe or react to them.
 *
 * Always rebuilds from scratch, so a retry never inherits stale taps from a failed cleanup.
 */
export function injectCalibrationOverlay(): void {
  const w = window as CalibrationWindow;
  if (w.__appiumCalibrationOverlay) {
    w.__appiumCalibrationOverlay.remove();
    delete w.__appiumCalibrationOverlay;
    delete w.__appiumCalibrationTaps;
  }
  if (w.__appiumCalibrationFocusGuard) {
    w.removeEventListener('mousedown', w.__appiumCalibrationFocusGuard, true);
    delete w.__appiumCalibrationFocusGuard;
  }
  const overlay = document.createElement('iframe');
  overlay.setAttribute('aria-hidden', 'true');
  overlay.tabIndex = -1;
  overlay.style.cssText =
    'position:fixed;top:0;left:0;width:100%;height:100%;' +
    'margin:0;padding:0;border:0;background:transparent;z-index:2147483647;';
  // Not body: a shadow root on body hides its light DOM children.
  document.documentElement.appendChild(overlay);
  const overlayDocument = overlay.contentDocument;
  if (!overlayDocument) {
    overlay.remove();
    throw new Error('Cannot access the document of the calibration overlay iframe');
  }
  const taps: {x: number; y: number}[] = [];
  w.__appiumCalibrationTaps = taps;
  // Keep focus where it is, so calibration doesn't blur an active input and dismiss the keyboard.
  // Guard the page too: a tap can hit it before the new overlay becomes hit-testable.
  const keepFocus = (event: Event) => event.preventDefault();
  w.__appiumCalibrationFocusGuard = keepFocus;
  w.addEventListener('mousedown', keepFocus, true);
  overlayDocument.addEventListener('mousedown', keepFocus, true);
  overlayDocument.addEventListener(
    'click',
    (event) => {
      // Match the parent-page client coordinates used by element geometry atoms.
      // A fixed iframe can move relative to that viewport when Safari zooms/pans.
      const rect = overlay.getBoundingClientRect();
      taps.push({x: event.clientX + rect.left, y: event.clientY + rect.top});
    },
    true,
  );
  w.__appiumCalibrationOverlay = overlay;
}

/** Removes the overlay, its recorded taps and the focus guard. */
export function removeCalibrationOverlay(): void {
  const w = window as CalibrationWindow;
  if (w.__appiumCalibrationFocusGuard) {
    w.removeEventListener('mousedown', w.__appiumCalibrationFocusGuard, true);
    delete w.__appiumCalibrationFocusGuard;
  }
  if (w.__appiumCalibrationOverlay) {
    w.__appiumCalibrationOverlay.remove();
    delete w.__appiumCalibrationOverlay;
    delete w.__appiumCalibrationTaps;
  }
}

/**
 * Returns every tap the overlay has observed so far, so the caller can correlate a tap by index:
 * a native tap can resolve before the webview's click handler has recorded it.
 */
export function readCalibrationTaps(): {x: number; y: number}[] {
  return (window as CalibrationWindow).__appiumCalibrationTaps || [];
}

/** Reads the layout and visual viewport geometry of the page. */
export function readViewportState() {
  const vv = window.visualViewport;
  return {
    visibilityState: document.visibilityState,
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    isScrolledToTop: document.documentElement.scrollTop === 0 && document.body.scrollTop === 0,
    visualViewportWidth: vv ? vv.width : window.innerWidth,
    visualViewportHeight: vv ? vv.height : window.innerHeight,
    visualViewportOffsetLeft: vv ? vv.offsetLeft : 0,
    visualViewportOffsetTop: vv ? vv.offsetTop : 0,
    visualViewportScale: vv ? vv.scale : 1,
  };
}

/**
 * Sums each ancestor iframe's offset up to the top document.
 * `frameElement` is null for a cross-origin frame, which doubles as that signal.
 */
export function readFrameChainOffset(): FrameChainOffset {
  let w: Window = window;
  let offsetX = 0;
  let offsetY = 0;
  while (w !== w.top) {
    const frame = w.frameElement;
    if (!frame) {
      return {crossOrigin: true};
    }
    const rect = frame.getBoundingClientRect();
    offsetX += rect.left;
    offsetY += rect.top;
    w = w.parent;
  }
  return {crossOrigin: false, offsetX, offsetY};
}
