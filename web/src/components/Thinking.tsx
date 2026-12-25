import { useEffect, useState } from "react";

const LINES = [
  "Good food takes time. Good suggestions take a few seconds.",
  "Asking the biryani if it's ready to be seen…",
  "Convincing the dosa to stay crisp…",
  "Life is short. Order the dessert too.",
  "Checking which kitchen smells the best right now…",
  "Chai first, big decisions later.",
  "Reading menus so you don't have to…",
  "Calories don't count while you're deciding.",
  "Negotiating with the samosas…",
  "First we eat, then we do everything else.",
  "Looking for extra chutney…",
  "Somewhere, a tandoor is warming up for you.",
];
const EVERY_MS = 3500;
const SLOW_AFTER = 6; // lines shown before admitting it is slow (about 20 seconds)

/** Shown while Genie works: a random food line that changes every few seconds. */
export function Thinking() {
  const [line, setLine] = useState(() => Math.floor(Math.random() * LINES.length));
  const [shown, setShown] = useState(1);
  useEffect(() => {
    const t = setInterval(() => {
      // Step by 1 to n-1, so the same line never repeats back to back.
      setLine((l) => (l + 1 + Math.floor(Math.random() * (LINES.length - 1))) % LINES.length);
      setShown((n) => n + 1);
    }, EVERY_MS);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="thinking" role="status" aria-label="Genie is thinking">
      <span className="dots"><i /><i /><i /></span>
      <span key={shown} className="thinking-line" aria-hidden="true">
        {shown > SLOW_AFTER ? "This is taking longer than usual. Still working on it…" : LINES[line]}
      </span>
    </div>
  );
}
