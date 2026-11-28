import { useEffect, useState } from "react";

// Returns whole seconds remaining until a Date.now()-style timestamp.
// The interval only updates "now"; remaining time is derived during render.
// maxSeconds keeps a freshly reset timer from showing a stale higher value
// until the next tick (for example right after a resend).
const useCountdown = (target: number | null, maxSeconds?: number): number => {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (target === null) return;

    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [target]);

  if (target === null) return 0;
  const remaining = Math.max(0, Math.ceil((target - now) / 1000));
  return maxSeconds === undefined ? remaining : Math.min(remaining, maxSeconds);
};

export default useCountdown;
