/**
 * Pure overflow arrangement for a manifest-laid-out `BreditorToolbar`.
 *
 * The function performs no DOM access. The toolbar measures once per resize
 * (group widths, the row's content width, the flex gap and the "More" button
 * width) and passes plain numbers here, so equal inputs always produce the
 * same arrangement and applying it cannot feed back into the next input.
 */

/** One measured layout group in declared order. */
export interface ToolbarOverflowGroupInput {
  readonly id: string;
  /** Zero-based declared row (row breaks start a new row). */
  readonly row: number;
  /** Higher priorities stay visible longer. */
  readonly priority: number;
  /** Natural inline size in CSS pixels. */
  readonly width: number;
}

/** Measured inputs for one arrangement. */
export interface ToolbarOverflowInput {
  readonly groups: readonly ToolbarOverflowGroupInput[];
  /** Content inline size available to every row. */
  readonly available: number;
  /** Flex gap between adjacent row items. */
  readonly gap: number;
  /** Inline size of the "More" button, placed last on the last row. */
  readonly moreWidth: number;
}

/** Group ids moved into the overflow menu, in declared order. */
export interface ToolbarOverflowArrangement {
  readonly overflow: readonly string[];
}

/** Sub-pixel tolerance for fractional layout widths. */
const FIT_TOLERANCE = 0.5;

function finiteNonNegative(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Chooses which groups overflow.
 *
 * Every declared row must fit `available`. While some row does not fit, the
 * lowest-priority visible group of an overflowing row moves to the menu; on a
 * priority tie the later declared group moves first. Once anything overflows
 * the last row also carries the "More" button. The loop is bounded by the group
 * count. If a row still cannot fit after all of its groups have left (for
 * example a "More" button wider than the toolbar), the result keeps whatever
 * was removed rather than looping.
 */
export function computeToolbarOverflow(
  input: ToolbarOverflowInput,
): ToolbarOverflowArrangement {
  const groups = input.groups;
  // An unbounded row (Infinity) fits everything; NaN is treated as no room.
  const available = Number.isNaN(input.available)
    ? 0
    : Math.max(0, input.available);
  const gap = finiteNonNegative(input.gap);
  const moreWidth = finiteNonNegative(input.moreWidth);
  let lastRow = 0;
  for (const group of groups) lastRow = Math.max(lastRow, group.row);
  const hidden = new Set<number>();

  const rowWidth = (row: number): number => {
    let width = 0;
    let items = 0;
    for (let index = 0; index < groups.length; index += 1) {
      const group = groups[index]!;
      if (group.row !== row || hidden.has(index)) continue;
      width += finiteNonNegative(group.width);
      items += 1;
    }
    if (row === lastRow && hidden.size > 0) {
      width += moreWidth;
      items += 1;
    }
    return width + gap * Math.max(0, items - 1);
  };

  for (let step = 0; step < groups.length; step += 1) {
    let victim = -1;
    for (let row = 0; row <= lastRow; row += 1) {
      if (rowWidth(row) <= available + FIT_TOLERANCE) continue;
      for (let index = 0; index < groups.length; index += 1) {
        const group = groups[index]!;
        if (group.row !== row || hidden.has(index)) continue;
        if (
          victim === -1 ||
          group.priority < groups[victim]!.priority ||
          (group.priority === groups[victim]!.priority && index > victim)
        ) {
          victim = index;
        }
      }
    }
    if (victim === -1) break;
    hidden.add(victim);
  }

  const overflow: string[] = [];
  for (let index = 0; index < groups.length; index += 1) {
    if (hidden.has(index)) overflow.push(groups[index]!.id);
  }
  return Object.freeze({ overflow: Object.freeze(overflow) });
}
