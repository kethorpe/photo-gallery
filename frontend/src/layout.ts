export interface Placed {
  index: number;
  width: number;
  height: number;
}

export interface JustifyResult {
  rows: Placed[][];
  /** Photos left over that don't fill a row yet. Only non-empty when `holdTail` is set. */
  withheld: number;
}

/**
 * Flickr-style rows: every row is exactly `width` wide, photos keep their aspect ratio, and row
 * height flexes around `target`. Appending photos never changes earlier rows, so new pages of
 * an endless scroll slot in without anything on screen moving.
 *
 * `holdTail`: while more photos are still coming, a short last row would be stretched or
 * re-laid-out when the next page arrives, so it is withheld until the rest shows up. When the
 * feed has ended, the short row is shown at the target height instead of being stretched.
 */
export function justify(aspects: number[], width: number, target: number, gap: number, holdTail: boolean): JustifyResult {
  const rows: Placed[][] = [];
  if (width <= 0 || target <= 0) return { rows, withheld: aspects.length };

  let start = 0;
  let sum = 0;
  for (let i = 0; i < aspects.length; i++) {
    sum += aspects[i];
    const count = i - start + 1;
    if (sum * target + gap * (count - 1) >= width) {
      const height = (width - gap * (count - 1)) / sum;
      rows.push(aspects.slice(start, i + 1).map((a, k) => ({ index: start + k, width: a * height, height })));
      start = i + 1;
      sum = 0;
    }
  }

  const leftover = aspects.length - start;
  if (leftover === 0) return { rows, withheld: 0 };
  if (holdTail) return { rows, withheld: leftover };
  rows.push(aspects.slice(start).map((a, k) => ({ index: start + k, width: a * target, height: target })));
  return { rows, withheld: 0 };
}
