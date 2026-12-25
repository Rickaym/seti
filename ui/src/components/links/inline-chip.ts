/** The shape and size of a chip that sits inside a line of text, sized to the text around it. */
export const INLINE_CHIP = [
  'inline-flex max-w-full items-center gap-1 align-bottom',
  'rounded-sm border px-1.5 text-[length:max(12px,round(down,0.9em,2px))] leading-normal no-underline focus-ring',
].join(' ')
