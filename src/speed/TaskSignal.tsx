import "./taskSignal.css";

// Shared counts belong to a device, not any one worker at a desk.
export function TaskSignal({ waiting, errors, reduced }: {
  waiting: number; errors: number; reduced?: boolean;
}) {
  if (!waiting && !errors) return null;
  return <svg aria-hidden="true" className="task-signal" viewBox="0 0 32 24"
    key={waiting + ":" + errors} data-reduced={!!reduced} data-error={!!errors}>
    <g className="signal-face">
      <path d="M14 6V3" stroke="currentColor" strokeWidth="2" />
      <circle cx="14" cy="3" r="2" fill="currentColor" />
      <rect x="2" y="6" width="23" height="16" rx="6" fill="currentColor" />
      <rect x="5" y="9" width="17" height="10" rx="4" fill="#18253a" />
      {errors ? <path d="M9 12l2 2-2 2m9-4-2 2 2 2" stroke="currentColor"
        strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        : <path d="M10 13v2m7-2v2" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />}
    </g>
    {waiting > 0 && <g className="signal-hand" stroke="#ffe0a1" strokeLinecap="round">
      <path d="M23 19q6 0 5-9" fill="none" strokeWidth="2.5" />
      <path d="M26 5v4q2 3 4 0V5" fill="none" strokeWidth="2" />
    </g>}
  </svg>;
}
