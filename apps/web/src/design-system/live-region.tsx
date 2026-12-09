import { useEffect, useState } from 'react';

type Listener = (message: string) => void;
const listeners = new Set<Listener>();

/** Announce a change to screen readers (e.g. "Task moved to In Review"). */
export function announce(message: string) {
  listeners.forEach((l) => l(message));
}

export function LiveRegion() {
  const [message, setMessage] = useState('');
  useEffect(() => {
    const listener: Listener = (m) => {
      setMessage('');
      window.setTimeout(() => setMessage(m), 50);
    };
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);
  return (
    <div aria-live="polite" aria-atomic="true" className="sr-only">
      {message}
    </div>
  );
}
