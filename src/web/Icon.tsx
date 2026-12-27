import type { IconName } from './pages';

/** A small line icon, drawn here; it takes the colour of the text around it. */
export function Icon({ name }: { name: IconName }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
    >
      {name === 'overview' ? (
        <>
          <rect x="3.5" y="3.5" width="7" height="7" rx="2" />
          <rect x="13.5" y="3.5" width="7" height="7" rx="2" />
          <rect x="3.5" y="13.5" width="7" height="7" rx="2" />
          <rect x="13.5" y="13.5" width="7" height="7" rx="2" />
        </>
      ) : name === 'weekly' ? (
        <>
          <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
          <path d="M3.5 10h17M8 3v4M16 3v4" />
        </>
      ) : name === 'body' ? (
        <>
          <rect x="4" y="4" width="16" height="16" rx="4" />
          <path d="M9 9.5a4 4 0 0 1 6 0l-2 2" strokeLinejoin="round" />
        </>
      ) : name === 'cardio' ? (
        <path d="M3 12h4l2.5-6 5 12 2.5-6h4" strokeLinejoin="round" />
      ) : name === 'movements' ? (
        <>
          <path d="M8 12h8" />
          <rect x="4.5" y="7" width="3.5" height="10" rx="1" />
          <rect x="16" y="7" width="3.5" height="10" rx="1" />
          <path d="M2.5 10v4M21.5 10v4" />
        </>
      ) : name === 'strength' ? (
        <>
          <path d="M9 9V7a3 3 0 0 1 6 0v2" />
          <path d="M6.5 11a5.5 5.5 0 1 1 11 0c0 3-1.2 5.8-2 8h-7c-.8-2.2-2-5-2-8z" strokeLinejoin="round" />
        </>
      ) : name === 'workouts' ? (
        <>
          <path d="M9 6h11M9 12h11M9 18h11" />
          <circle cx="4.5" cy="6" r="1" />
          <circle cx="4.5" cy="12" r="1" />
          <circle cx="4.5" cy="18" r="1" />
        </>
      ) : (
        <>
          <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
          <circle cx="15" cy="7" r="2" />
          <circle cx="9" cy="17" r="2" />
        </>
      )}
    </svg>
  );
}
