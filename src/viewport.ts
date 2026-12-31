export interface BoundedViewportInput {
  termRows?: number | undefined;
  maxWidth?: number | undefined;
  topLines: string[];
  choiceBlocks: string[][];
  bottomLines: string[];
  focusedChoiceIdx: number;
  prevScrollStart: number;
  totalOptionCount: number;
  checkedCount?: number | undefined;
  formatTopScrollBar?: (hiddenAbove: number, statusHint: string) => string;
  formatBottomScrollBar?: (hiddenBelow: number, statusHint: string) => string;
}

export interface BoundedViewportOutput {
  lines: string[];
  scrollStart: number;
  visibleEnd: number;
  visibleCount: number;
  maxRows: number;
}

export function resolveMaxViewportRows(termRows?: number): number {
  const rawRows =
    typeof termRows === "number" && Number.isFinite(termRows) && termRows > 0
      ? Math.trunc(termRows)
      : typeof process !== "undefined" &&
          typeof process.stdout?.rows === "number" &&
          Number.isFinite(process.stdout.rows) &&
          process.stdout.rows > 0
        ? Math.trunc(process.stdout.rows)
        : 40;
  return Math.max(18, rawRows - 5);
}

export function renderBoundedViewport(input: BoundedViewportInput): BoundedViewportOutput {
  const maxRows = resolveMaxViewportRows(input.termRows);
  const { topLines, choiceBlocks, bottomLines } = input;
  const totalChoices = choiceBlocks.length;

  if (totalChoices === 0) {
    return {
      lines: [...topLines, ...bottomLines],
      scrollStart: 0,
      visibleEnd: -1,
      visibleCount: 0,
      maxRows,
    };
  }

  const totalChoiceHeight = choiceBlocks.reduce((sum, blk) => sum + blk.length, 0);
  const availableMiddleRows = Math.max(4, maxRows - topLines.length - bottomLines.length);

  if (totalChoiceHeight <= availableMiddleRows) {
    const flat: string[] = [];
    for (const blk of choiceBlocks) flat.push(...blk);
    return {
      lines: [...topLines, ...flat, ...bottomLines],
      scrollStart: 0,
      visibleEnd: totalChoices - 1,
      visibleCount: totalChoices,
      maxRows,
    };
  }

  const clampedFocus = Math.max(0, Math.min(totalChoices - 1, input.focusedChoiceIdx));
  let start = Math.max(0, Math.min(totalChoices - 1, input.prevScrollStart));

  if (clampedFocus < start) {
    start = clampedFocus;
  }

  const sumBlockHeights = (from: number, to: number): number => {
    let s = 0;
    for (let i = from; i <= to; i++) {
      s += choiceBlocks[i]!.length;
    }
    return s;
  };

  while (start < clampedFocus) {
    const hasTop = start > 0 ? 1 : 0;
    const hasBottom = clampedFocus < totalChoices - 1 ? 1 : 0;
    const needed = sumBlockHeights(start, clampedFocus) + hasTop + hasBottom;
    if (needed <= availableMiddleRows) {
      break;
    }
    start++;
  }

  const hasTop = start > 0 ? 1 : 0;
  let end = start;
  let usedHeight = choiceBlocks[start]!.length;

  while (end + 1 < totalChoices) {
    const nextHeight = choiceBlocks[end + 1]!.length;
    const willHaveBottom = end + 1 < totalChoices - 1 ? 1 : 0;
    if (hasTop + usedHeight + nextHeight + willHaveBottom <= availableMiddleRows) {
      end++;
      usedHeight += nextHeight;
    } else {
      break;
    }
  }

  const hasBottom = end < totalChoices - 1 ? 1 : 0;
  const middleBudget = Math.max(1, availableMiddleRows - hasTop - hasBottom);
  const middleLines: string[] = [];

  const posHint = `${Math.min(clampedFocus + 1, input.totalOptionCount)}/${input.totalOptionCount}`;
  const checkedHint =
    typeof input.checkedCount === "number" ? ` · ${input.checkedCount} checked` : "";
  const statusHint = `${posHint}${checkedHint}`;

  const defaultEllipsis =
    input.maxWidth !== undefined && input.maxWidth < 6
      ? `${" ".repeat(Math.max(0, input.maxWidth - 1))}…`.slice(0, Math.max(1, input.maxWidth))
      : "     …";

  if (hasTop > 0) {
    const rawTop = `  ↑ ${start} more above (#1..#${start}) · PgUp    [${statusHint}]`;
    const defaultTop =
      input.maxWidth !== undefined && rawTop.length > input.maxWidth
        ? `${rawTop.slice(0, Math.max(0, input.maxWidth - 1))}…`.slice(0, Math.max(1, input.maxWidth))
        : rawTop;
    middleLines.push(
      input.formatTopScrollBar
        ? input.formatTopScrollBar(start, statusHint)
        : defaultTop,
    );
  }

  if (start === end && choiceBlocks[start]!.length > middleBudget) {
    const singleBlock = choiceBlocks[start]!;
    if (middleBudget <= 1) {
      middleLines.push(singleBlock[0]!);
    } else {
      middleLines.push(...singleBlock.slice(0, middleBudget - 1), defaultEllipsis);
    }
  } else {
    for (let i = start; i <= end; i++) {
      middleLines.push(...choiceBlocks[i]!);
    }
  }

  if (hasBottom > 0) {
    const remainingBelow = totalChoices - 1 - end;
    const rawBottom = `  ↓ ${remainingBelow} more below · PgDn    [${statusHint}]`;
    const defaultBottom =
      input.maxWidth !== undefined && rawBottom.length > input.maxWidth
        ? `${rawBottom.slice(0, Math.max(0, input.maxWidth - 1))}…`.slice(0, Math.max(1, input.maxWidth))
        : rawBottom;
    middleLines.push(
      input.formatBottomScrollBar
        ? input.formatBottomScrollBar(remainingBelow, statusHint)
        : defaultBottom,
    );
  }

  return {
    lines: [...topLines, ...middleLines, ...bottomLines],
    scrollStart: start,
    visibleEnd: end,
    visibleCount: end - start + 1,
    maxRows,
  };
}
