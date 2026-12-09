import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

// Teach tailwind-merge the design-system spacing tokens (h-control, h-row, p-cell…) so overrides such as
// `h-8` replace `h-control` instead of both classes being emitted.
const twMerge = extendTailwindMerge({ extend: { theme: { spacing: ['control', 'row', 'cell'] } } });

/** Merge conditional class names, letting later Tailwind utilities win. */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
