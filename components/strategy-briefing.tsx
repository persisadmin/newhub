"use client";
import { useEffect, useRef, useState } from "react";
import { Play, Square, Pause, Eye, EyeOff, Volume2 } from "lucide-react";
import { Button, Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui";

/** Remove Gemini TTS inline vocal tags (<sigh>, <short pause>, …) for the
 *  on-screen transcript and the browser-speech fallback. */
function stripVocalTags(text: string): string {
  return text.replace(/<[^>]{1,40}>/g, "").replace(/ {2,}/g, " ").trim();
}

/** Split text into speakable chunks (sentences/paragraphs, ~200 chars max each).
 *  Chrome silently fails or stalls on very long utterances — queueing short
 *  chunks is the reliable workaround. */
function chunkText(text: string): string[] {
  const sentences = text
    .replace(/\n+/g, ". ")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const chunks: string[] = [];
  let current = "";
  for (const s of sentences) {
    if ((current + " " + s).trim().length > 200 && current) {
      chunks.push(current);
      current = s;
    } else {
      current = (current + " " + s).trim();
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

function pickVoice(): SpeechSynthesisVoice | null {
  const voices = window.speechSynthesis.getVoices();
  return (
    voices.find((v) => /^ms([-_]|$)/i.test(v.lang)) ??
    voices.find((v) => /^id([-_]|$)/i.test(v.lang)) ??
    voices.find((v) => /^en[-_]/i.test(v.lang)) ??
    voices[0] ??
    null
  );
}

/**
 * Site Strategy Briefing — plays the AI-generated veteran-contractor narrative
 * aloud using the browser's speech synthesis. The text itself stays hidden
 * unless the user expands the transcript.
 */
export function StrategyBriefing({ narrative, projectId, audioParts = 0 }: { narrative: string; projectId: string; audioParts?: number }) {
  const [speaking, setSpeaking] = useState(false);
  /** Playback is paused — the button becomes Resume. */
  const [paused, setPaused] = useState(false);
  const [supported, setSupported] = useState(true);
  const [showText, setShowText] = useState(false);
  const [voiceReady, setVoiceReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const queueRef = useRef<string[]>([]);
  const cancelledRef = useRef(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const partRef = useRef(0);
  /** The chunk currently being spoken, so a pause can put it back. */
  const currentChunkRef = useRef<string | null>(null);
  /** True while moving from one audio part to the next, so the element's
   *  pause event is not mistaken for the user pausing. */
  const advancingRef = useRef(false);
  const hasStudioAudio = audioParts > 0;

  useEffect(() => {
    const ok = typeof window !== "undefined" && "speechSynthesis" in window;
    setSupported(ok);
    if (!ok) return;
    // Voices load asynchronously in Chrome — wait for them.
    const onVoices = () => setVoiceReady(true);
    if (window.speechSynthesis.getVoices().length > 0) setVoiceReady(true);
    window.speechSynthesis.addEventListener("voiceschanged", onVoices);
    return () => {
      window.speechSynthesis.removeEventListener("voiceschanged", onVoices);
      cancelledRef.current = true;
      window.speechSynthesis.cancel();
    };
  }, []);

  function speakNext() {
    if (cancelledRef.current) return;
    const next = queueRef.current.shift();
    if (!next) {
      setSpeaking(false);
      setPaused(false);
      currentChunkRef.current = null;
      return;
    }
    currentChunkRef.current = next;
    const utter = new SpeechSynthesisUtterance(next);
    utter.rate = 0.95;
    utter.pitch = 1;
    utter.lang = "ms-MY";
    const voice = pickVoice();
    if (voice) utter.voice = voice;
    utter.onend = () => {
      currentChunkRef.current = null;
      speakNext();
    };
    utter.onerror = (e) => {
      if (cancelledRef.current || e.error === "canceled" || e.error === "interrupted") return;
      setError(`Playback error: ${e.error}. Try the transcript, or a different browser.`);
      setSpeaking(false);
      setPaused(false);
    };
    window.speechSynthesis.speak(utter);
  }

  function playPart() {
    if (cancelledRef.current || !audioRef.current) return;
    if (partRef.current >= audioParts) {
      setSpeaking(false);
      setPaused(false);
      return;
    }
    advancingRef.current = true;
    audioRef.current.src = `/api/projects/${projectId}/briefing-audio?part=${partRef.current}`;
    audioRef.current.play().catch((e) => {
      advancingRef.current = false;
      setError(`Audio playback failed: ${String(e?.message ?? e)}. Try again or use the transcript.`);
      setSpeaking(false);
      setPaused(false);
    });
  }

  /** Start from the beginning. */
  function start() {
    setError(null);
    cancelledRef.current = false;
    if (hasStudioAudio && audioRef.current) {
      partRef.current = 0;
      setPaused(false);
      setSpeaking(true);
      playPart();
      return;
    }
    if (!supported) return;
    queueRef.current = chunkText(stripVocalTags(narrative));
    window.speechSynthesis.cancel();
    setPaused(false);
    setSpeaking(true);
    speakNext();
  }

  /** Pause without losing the position. */
  function pause() {
    if (hasStudioAudio && audioRef.current) {
      audioRef.current.pause();
      // The element's own onPause handler sets the state, but set it here too
      // so the button responds even if the event is coalesced.
      setSpeaking(true);
      setPaused(true);
      return;
    }
    // The browser speech API has no pause — only cancel. So the chunk being
    // spoken is put back at the front of the queue and re-spoken from its
    // start on resume.
    if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
      window.speechSynthesis.cancel();
      if (currentChunkRef.current) {
        queueRef.current.unshift(currentChunkRef.current);
        currentChunkRef.current = null;
      }
      setPaused(true);
    }
  }

  /** Resume from where it was paused. */
  function resume() {
    setError(null);
    cancelledRef.current = false;
    if (hasStudioAudio && audioRef.current) {
      advancingRef.current = false;
      audioRef.current.play().catch((e) => {
        setError(`Audio playback failed: ${String(e?.message ?? e)}. Try again or use the transcript.`);
        setSpeaking(false);
        setPaused(false);
      });
      setPaused(false);
      return;
    }
    if (!supported) return;
    window.speechSynthesis.cancel();
    setPaused(false);
    setSpeaking(true);
    speakNext();
  }

  /** The single Play/Stop button. */
  function toggle() {
    if (paused) {
      resume();
      return;
    }
    if (speaking) {
      // Stop: abandon playback entirely.
      cancelledRef.current = true;
      advancingRef.current = false;
      audioRef.current?.pause();
      window.speechSynthesis.cancel();
      setSpeaking(false);
      setPaused(false);
      return;
    }
    start();
  }

  const words = narrative.split(/\s+/).length;
  const minutes = Math.max(1, Math.round(words / 140));

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Volume2 size={16} className="text-primary" /> Site Strategy Briefing
            </CardTitle>
            <CardDescription>
              A veteran Malaysian contractor&rsquo;s game plan for this tender — in Bahasa Melayu, generated by AI. ~{minutes} min listen.{hasStudioAudio ? " Studio voice." : ""}
            </CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant={speaking ? "outline" : "default"} onClick={toggle} disabled={!hasStudioAudio && (!supported || !voiceReady)}>
              {speaking && !paused ? <Square size={12} /> : <Play size={12} />}
              {paused ? "Play briefing" : speaking ? "Stop" : (hasStudioAudio || voiceReady) ? "Play briefing" : "Loading voice…"}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={paused ? resume : pause}
              disabled={!speaking && !paused && !(hasStudioAudio && audioRef.current)}
              aria-label={paused ? "Resume briefing" : "Pause briefing"}
            >
              {paused ? <Play size={12} /> : <Pause size={12} />} {paused ? "Resume" : "Pause"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setShowText((v) => !v)}>
              {showText ? <EyeOff size={12} /> : <Eye size={12} />} {showText ? "Hide transcript" : "Transcript"}
            </Button>
          </div>
        </div>
      </CardHeader>
      {error && (
        <CardContent>
          <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>
        </CardContent>
      )}
      {showText && (
        <CardContent>
          <p className="whitespace-pre-wrap text-sm leading-7 text-muted-foreground">{stripVocalTags(narrative)}</p>
        </CardContent>
      )}
      {!supported && !hasStudioAudio && (
        <CardContent>
          <p className="text-xs text-muted-foreground">Your browser doesn&rsquo;t support speech playback. Use the transcript instead.</p>
        </CardContent>
      )}
      {hasStudioAudio && (
        <audio
          ref={audioRef}
          preload="none"
          onEnded={() => { partRef.current += 1; playPart(); }}
          onPlay={() => { advancingRef.current = false; setSpeaking(true); setPaused(false); }}
          onPause={() => { if (!advancingRef.current && !cancelledRef.current && !audioRef.current?.ended) setPaused(true); }}
          onError={() => { if (!cancelledRef.current) { setError("Audio stream failed. Try again in a moment."); setSpeaking(false); setPaused(false); } }}
          className="hidden"
        />
      )}
    </Card>
  );
}
