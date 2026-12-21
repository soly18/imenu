import { useCallback, useEffect, useRef, useState } from 'react';

export type VoiceLang = 'he' | 'en' | 'ar' | 'ru';
export const VOICE_LOCALE: Record<VoiceLang, string> = { he: 'he-IL', en: 'en-US', ar: 'ar-SA', ru: 'ru-RU' };
const SR: any = typeof window !== 'undefined' ? ((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition) : null;
export const voiceSupported = !!SR;

/**
 * The browser's speech recogniser, kept listening until it is switched off: every finished sentence is passed to onSentence.
 * (It needs a secure page — https or localhost — and the microphone permission.)
 */
export function useVoiceOrder(lang: VoiceLang, onSentence: (s: string) => void, onError: (code: string) => void) {
  const [on, setOn] = useState(false), [interim, setInterim] = useState('');
  const rec = useRef<any>(null), want = useRef(false), cb = useRef(onSentence), eb = useRef(onError);
  cb.current = onSentence; eb.current = onError;

  const detach = () => { const r = rec.current; if (r) { r.onend = null; r.onresult = null; r.onerror = null; try { r.stop(); } catch { /* ignore */ } } rec.current = null; };
  const stop = useCallback(() => { want.current = false; setOn(false); setInterim(''); detach(); }, []);      // eslint-disable-line react-hooks/exhaustive-deps
  const start = useCallback(() => {
    if (!SR) { eb.current('unsupported'); return; }
    want.current = true; setOn(true);
    const r = new SR(); r.lang = VOICE_LOCALE[lang]; r.continuous = true; r.interimResults = true; r.maxAlternatives = 1;
    r.onresult = (e: any) => {
      let live = '';
      for (let i = e.resultIndex; i < e.results.length; i++) { const res = e.results[i]; if (res.isFinal) { const s = String(res[0].transcript || '').trim(); if (s) cb.current(s); } else live += res[0].transcript; }
      setInterim(live);
    };
    r.onerror = (e: any) => { if (e.error === 'no-speech' || e.error === 'aborted') return; eb.current(e.error); if (['not-allowed', 'service-not-allowed', 'language-not-supported'].includes(e.error)) stop(); };
    r.onend = () => { setInterim(''); if (want.current) { try { r.start(); } catch { /* already started */ } } };        // the browser ends a session after a silence: go on listening
    rec.current = r; try { r.start(); } catch { stop(); }
  }, [lang, stop]);

  useEffect(() => () => { want.current = false; detach(); }, []);      // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (want.current) { detach(); start(); } }, [lang]);      // eslint-disable-line react-hooks/exhaustive-deps
  return { on, interim, start, stop };
}
