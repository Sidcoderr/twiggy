import { useEffect, useRef, useState } from "react";

// Bonus: voice ordering with the browser's Web Speech API (speech in, speech out). en-IN copes with Hinglish.
export function useSpeech(onFinal: (text: string) => void) {
  const Rec: any = typeof window !== "undefined" ? (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition : undefined;
  const supported = { in: !!Rec, out: typeof window !== "undefined" && "speechSynthesis" in window };
  const [listening, setListening] = useState(false);
  const [speakOn, setSpeakOn] = useState(() => localStorage.getItem("genie.speak") === "1");
  const recRef = useRef<any>(null);
  const cb = useRef(onFinal);
  cb.current = onFinal;

  useEffect(() => localStorage.setItem("genie.speak", speakOn ? "1" : "0"), [speakOn]);

  const toggleListen = () => {
    if (!Rec) return;
    if (listening) {
      recRef.current?.stop();
      return;
    }
    const rec = new Rec();
    rec.lang = "en-IN";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (e: any) => {
      const text = e.results?.[0]?.[0]?.transcript;
      if (text) cb.current(text);
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    rec.start();
  };

  const speak = (text: string) => {
    if (!speakOn || !supported.out) return;
    const clean = text.replace(/[*_`#]/g, "").replace(/₹/g, "rupees ").slice(0, 600);
    const u = new SpeechSynthesisUtterance(clean);
    u.lang = "en-IN";
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
  };

  return { supported, listening, toggleListen, speakOn, setSpeakOn, speak };
}
