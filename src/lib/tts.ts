/**
 * SRS Section III.3.3 & IV.4:
 * - Synthesizes "Ding-Dong" bell chime via Web Audio API
 * - Speaks natural Vietnamese Text-to-Speech digit-by-digit:
 *   "Mời số... [A, không, không, không, năm]... đến quầy số... [không, ba]"
 * - Repeats 2 times per announcement with sequential queue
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
    const prefixSpoken = prefix === 'VIP' ? 'ưu tiên' : prefix;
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
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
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

      // Warm civic chime: E5 -> C5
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

function speakOnce(text: string): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      resolve();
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

      utter.onend = () => resolve();
      utter.onerror = () => resolve();
      window.speechSynthesis.speak(utter);
    } catch {
      resolve();
    }
  });
}

let announcementQueue: Promise<void> = Promise.resolve();

export function announceTicketCall(ticketNumber: string, counterNumber: string, enabled = true): string {
  const phrase = formatAnnouncementVietnamese(ticketNumber, counterNumber);
  if (!enabled) return phrase;

  announcementQueue = announcementQueue.then(async () => {
    await playDingDong();
    await speakOnce(phrase);
    await new Promise((r) => setTimeout(r, 450));
    await speakOnce(phrase);
  });

  return phrase;
}
