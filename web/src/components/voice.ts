import { useEffect, useState } from "react";

/** Reads Genie's replies aloud with the browser's built-in speech synthesis, when the user turns it on. */
export function useSpeech() {
  const supported = "speechSynthesis" in window;
  const [speakOn, setSpeakOn] = useState(() => localStorage.getItem("genie.speak") === "1");

  useEffect(() => {
    localStorage.setItem("genie.speak", speakOn ? "1" : "0");
    if (!speakOn && supported) window.speechSynthesis.cancel();
  }, [speakOn, supported]);

  const speak = (text: string) => {
    if (!speakOn || !supported) return;
    const clean = text.replace(/[*_`#]/g, "").replace(/₹/g, "rupees ").slice(0, 600);
    const u = new SpeechSynthesisUtterance(clean);
    u.lang = "en-IN";
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
  };

  return { supported, speakOn, setSpeakOn, speak };
}
