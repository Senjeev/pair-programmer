import { useEffect, useState } from "react";

const SLOW_AFTER = 5000;

/** Busy while a request runs, and "slow" once it has taken a while. A sleeping server can take long to answer. */
export function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (!busy) return;
    const timer = window.setTimeout(() => setSlow(true), SLOW_AFTER);
    return () => window.clearTimeout(timer);
  }, [busy]);
  return { busy, slow, setBusy };
}
