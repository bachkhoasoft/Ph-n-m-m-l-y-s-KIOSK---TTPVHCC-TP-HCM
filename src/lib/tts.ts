/**
 * Appendix v2.1.1 Section 5.2 & 3.9:
 * - Synthesizes "Ding-Dong" bell chime via Web Audio API
 * - Speaks natural Vietnamese Text-to-Speech using official letter names:
 *   A = a, B = bê, C = xê, D = đê, F = ép, G = giê, K = ca, V = vê
 *   "Mời số a, không, không, sáu, ba, đến quầy số không, một."
 * - Mode (a) sequential: reads 2 times (~11s, max 12s popup)
 * - Mode (b) batch merge: up to 3 tickets in one frame, each read 1 time (max 15s popup)
 * - Soft notification chime for Staff Console when a returned citizen arrives
 */

const VIETNAMESE_DIGITS: Record<string, string> = {
  '0': 'không',
  '1': 'một',
  '2': 'hai',
  '3': 'ba',
  '4': 'bốn',
  '5': 'năm',
  '6': 'sáu',
  '7': 'bảy',
  '8': 'tám',
  '9': 'chín',
};

const VIETNAMESE_LETTERS: Record<string, string> = {
  A: 'a',
  B: 'bê',
  C: 'xê',
  D: 'đê',
  E: 'e',
  F: 'ép',
  G: 'giê',
  H: 'hát',
  K: 'ca',
  M: 'em mờ',
  N: 'en nờ',
  P: 'pê',
  T: 'tê',
  V: 'vê',
};

function spellDigitsVietnamese(raw: string): string {
  return raw
    .split('')
    .map((ch) => VIETNAMESE_DIGITS[ch] ?? ch)
    .join(', ');
}

export function formatAnnouncementVietnamese(ticketNumber: string, counterNumber: string): string {
  const parts = ticketNumber.split('-');
  let spokenTicket = ticketNumber;
  if (parts.length === 2) {
    const [prefix, digits] = parts;
    const upper = prefix.toUpperCase();
    const prefixSpoken =
      upper === 'VIP'
        ? 'vê'
        : upper
            .split('')
            .map((ch) => VIETNAMESE_LETTERS[ch] ?? ch)
            .join(', ');
    spokenTicket = `${prefixSpoken}, ${spellDigitsVietnamese(digits)}`;
  } else {
    spokenTicket = spellDigitsVietnamese(ticketNumber);
  }
  const spokenCounter = spellDigitsVietnamese(counterNumber);
  return `Mời số ${spokenTicket}, đến quầy số ${spokenCounter}.`;
}

export function playDingDong(): Promise<void> {
  return new Promise((resolve) => {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) {
        resolve();
        return;
      }
      const ctx = new AudioCtx();
      const now = ctx.currentTime;

      const playNote = (freq: number, startOffset: number, duration: number) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + startOffset);
        gain.gain.setValueAtTime(0.001, now + startOffset);
        gain.gain.exponentialRampToValueAtTime(0.28, now + startOffset + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + startOffset);
        osc.stop(now + startOffset + duration);
      };

      playNote(659.25, 0, 0.55);
      playNote(523.25, 0.32, 0.75);

      setTimeout(() => {
        ctx.close().catch(() => undefined);
        resolve();
      }, 950);
    } catch {
      resolve();
    }
  });
}

/** Appendix 3.9: Soft chime in Staff Console when a transferred citizen returns */
export function playReturnChime(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(880, now);
    osc.frequency.setValueAtTime(1174.66, now + 0.14);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.18, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.45);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.46);
    setTimeout(() => ctx.close().catch(() => undefined), 550);
  } catch {
    // Ignore audio context errors
  }
}

function speakOnce(text: string): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setTimeout(resolve, 2500);
      return;
    }
    try {
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = 'vi-VN';
      utter.rate = 0.92;
      utter.pitch = 1.0;

      const voices = window.speechSynthesis.getVoices();
      const viVoice = voices.find((v) => v.lang.toLowerCase().startsWith('vi'));
      if (viVoice) {
        utter.voice = viVoice;
      }

      let settled = false;
      const done = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };
      utter.onend = done;
      utter.onerror = done;
      // Safety cap so a hung browser TTS engine never stalls the TV queue
      setTimeout(done, 5200);
      window.speechSynthesis.speak(utter);
    } catch {
      resolve();
    }
  });
}

let announcementQueue: Promise<void> = Promise.resolve();

export function announceBatchOrSingle(
  items: Array<{ ticketNumber: string; counterNumber: string }>,
  mode: 'sequential' | 'batch',
  enabled = true,
  onFinished?: () => void,
): string {
  const phrases = items.map((i) => formatAnnouncementVietnamese(i.ticketNumber, i.counterNumber));
  const combinedText = phrases.join(' ');
  const maxDurationMs = mode === 'batch' && items.length > 1 ? 15000 : 12000;

  if (!enabled) {
    setTimeout(() => onFinished?.(), Math.min(maxDurationMs, 6500));
    return combinedText;
  }

  announcementQueue = announcementQueue.then(async () => {
    const start = Date.now();
    await playDingDong();

    if (mode === 'batch' && items.length > 1) {
      // Mode (b): read each ticket once, max 15s total
      for (const phrase of phrases) {
        if (Date.now() - start > 13500) break;
        await speakOnce(phrase);
        await new Promise((r) => setTimeout(r, 250));
      }
    } else {
      // Mode (a): read twice, max 12s total
      for (const phrase of phrases) {
        await speakOnce(phrase);
        if (Date.now() - start < 9500) {
          await new Promise((r) => setTimeout(r, 350));
          await speakOnce(phrase);
        }
      }
    }
    onFinished?.();
  });

  return combinedText;
}

export function announceTicketCall(ticketNumber: string, counterNumber: string, enabled = true): string {
  return announceBatchOrSingle([{ ticketNumber, counterNumber }], 'sequential', enabled);
}
