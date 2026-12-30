/** Reads the position and size of the window. */
export function readWindowRect(): {x: number; y: number; width: number; height: number} {
  return {
    x: window.screenX || 0,
    y: window.screenY || 0,
    width: window.innerWidth,
    height: window.innerHeight,
  };
}

/** Reads how far the page is scrolled, as `[x, y]`. */
export function readScrollOffset(): [number, number] {
  return [
    Math.max(window.pageXOffset, document.documentElement.scrollLeft, document.body.scrollLeft),
    Math.max(window.pageYOffset, document.documentElement.scrollTop, document.body.scrollTop),
  ];
}
