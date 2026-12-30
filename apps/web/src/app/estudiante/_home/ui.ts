/** Classes shared by the blocks of the student home (M6-23). Tokens only. */

export const CARD = "min-w-0 rounded-lg border bg-surface";

export const BLOCK_TITLE =
  "font-display text-lg font-bold text-foreground [font-variant-numeric:lining-nums]";

const FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/** A link on its own line: a full touch target on phones. */
export const TEXT_LINK = `inline-flex min-h-11 items-center rounded-sm text-sm font-medium text-accent-text underline underline-offset-4 hover:text-accent-hover md:pointer-fine:min-h-6 ${FOCUS}`;

/** A link inside a sentence, tall enough to tap. */
export const INLINE_LINK = `rounded-sm py-1 font-medium text-accent-text underline underline-offset-4 hover:text-accent-hover ${FOCUS}`;

/** The link at the end of a block title: its colour says it is one. */
export const HEADER_LINK = `inline-flex min-h-11 shrink-0 items-center rounded-sm text-sm font-medium text-accent-text underline-offset-[3px] hover:text-accent-hover hover:underline md:pointer-fine:min-h-6 ${FOCUS}`;

/** Height of every button of the home: 44 px on phones. */
export const BUTTON = "min-h-11 md:pointer-fine:min-h-9";
