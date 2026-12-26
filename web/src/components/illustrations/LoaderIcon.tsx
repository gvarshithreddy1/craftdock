import { cn } from '../../lib/cn';
import type { ServerLoader } from '../../lib/types';

/**
 * Official mod loader vector emblems sourced from Modrinth's loader tag registry.
 * Uses currentColor so icons inherit semantic design tokens cleanly.
 */
export function LoaderIcon({
  loader,
  className = 'h-5 w-5',
}: {
  loader: ServerLoader;
  className?: string;
}) {
  if (loader === 'fabric') {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={cn('shrink-0', className)}
        aria-hidden="true"
      >
        <path
          strokeWidth="23"
          d="m820 761-85.6-87.6c-4.6-4.7-10.4-9.6-25.9 1-19.9 13.6-8.4 21.9-5.2 25.4 8.2 9 84.1 89 97.2 104 2.5 2.8-20.3-22.5-6.5-39.7 5.4-7 18-12 26-3 6.5 7.3 10.7 18-3.4 29.7-24.7 20.4-102 82.4-127 103-12.5 10.3-28.5 2.3-35.8-6-7.5-8.9-30.6-34.6-51.3-58.2-5.5-6.3-4.1-19.6 2.3-25 35-30.3 91.9-73.8 111.9-90.8"
          transform="matrix(.08671 0 0 .0867 -49.8 -56)"
        />
      </svg>
    );
  }

  if (loader === 'neoforge') {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={cn('shrink-0', className)}
        aria-hidden="true"
      >
        <path d="m12 19.2v2" />
        <path d="m8.4 1.3c0.5 1.5 0.7 3 0.1 4.6-0.2 0.5-0.9 1.5-1.6 1.5m8.7-6.1c-0.5 1.5-0.7 3-0.1 4.6 0.2 0.6 0.9 1.5 1.6 1.5" />
        <path d="m3.6 15.8h-1.7m18.5 0h1.7" />
        <path d="m3.2 12.1h-1.7m19.3 0h1.8" />
        <path d="m8.1 12.7v1.6m7.8-1.6v1.6" />
        <path d="m10.8 18h1.2m0 1.2-1.2-1.2m2.4 0h-1.2m0 1.2 1.2-1.2" />
        <path d="m4 9.7c-0.5 1.2-0.8 2.4-0.8 3.7 0 3.1 2.9 6.3 5.3 8.2 0.9 0.7 2.2 1.1 3.4 1.1m0.1-17.8c-1.1 0-2.1 0.2-3.2 0.7m11.2 4.1c0.5 1.2 0.8 2.4 0.8 3.7 0 3.1-2.9 6.3-5.3 8.2-0.9 0.7-2.2 1.1-3.4 1.1m-0.1-17.8c1.1 0 2.1 0.2 3.2 0.7" />
        <path d="m4 9.7c-0.2-1.8-0.3-3.7 0.5-5.5s2.2-2.6 3.9-3m11.6 8.5c0.2-1.9 0.3-3.7-0.5-5.5s-2.2-2.6-3.9-3" />
        <path d="m12 21.2-2.4 0.4m2.4-0.4 2.4 0.4" />
      </svg>
    );
  }

  if (loader === 'forge') {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={cn('shrink-0', className)}
        aria-hidden="true"
      >
        <path d="M2 7.5h8v-2h12v2s-7 3.4-7 6 3.1 3.1 3.1 3.1l.9 3.9H5l1-4.1s3.8.1 4-2.9c.2-2.7-6.5-.7-8-6Z" />
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn('shrink-0', className)}
      aria-hidden="true"
    >
      <path d="m12 18 6 2 3-17L2 14l6 2" />
      <path d="m9 21-1-5 4 2-3 3Z" />
      <path fill="currentColor" stroke="none" d="m12 18-4-2 10-9-6 11Z" />
    </svg>
  );
}
