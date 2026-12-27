import { SimEvent } from './sim.js';

const AUDIO_STORAGE_KEY = 'rainline.audio';

interface StoredAudioPrefs {
  volume: number;
  muted: boolean;
}

function readInitialAudioPrefs(): StoredAudioPrefs {
  let volume = 0.75;
  let muted = false;

  try {
    const raw = window.localStorage.getItem(AUDIO_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredAudioPrefs>;
      if (typeof parsed.volume === 'number' && Number.isFinite(parsed.volume)) {
        volume = Math.max(0, Math.min(1, parsed.volume));
      }
      if (typeof parsed.muted === 'boolean') {
        muted = parsed.muted;
      }
    }
  } catch {
    // Ignore storage access errors in private iframes
  }

  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('mute') === '1' || params.get('muted') === '1') {
      muted = true;
    }
  } catch {
    // Ignore URL errors
  }

  return { volume, muted };
}

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted: boolean;
  private volume: number;
  private crackleCooldown = 0.6;
  private disposed = false;

  constructor() {
    const prefs = readInitialAudioPrefs();
    this.volume = prefs.volume;
    this.muted = prefs.muted;
  }

  isMuted(): boolean {
    return this.muted;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.02);
    }
    try {
      window.localStorage.setItem(
        AUDIO_STORAGE_KEY,
        JSON.stringify({ volume: this.volume, muted: this.muted })
      );
    } catch {
      // Ignore storage failures
    }
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    if (!this.muted) {
      this.unlock();
    }
    return this.muted;
  }

  unlock(): void {
    if (this.disposed || this.muted) return;
    if (!this.ctx) {
      const AudioCtor =
        window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) return;
      this.ctx = new AudioCtor();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : this.volume;
      this.masterGain.connect(this.ctx.destination);
      this.noiseBuffer = this.buildNoiseBuffer(this.ctx);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  suspend(): void {
    if (this.disposed || !this.ctx || this.ctx.state !== 'running') return;
    this.ctx.suspend().catch(() => {});
  }

  resume(): void {
    if (this.disposed || this.muted || !this.ctx || this.ctx.state !== 'suspended') return;
    this.ctx.resume().catch(() => {});
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const ctx = this.ctx;
    const masterGain = this.masterGain;
    this.ctx = null;
    this.masterGain = null;
    this.noiseBuffer = null;

    if (masterGain) {
      try {
        masterGain.disconnect();
      } catch {
        // Ignore disconnect errors on teardown
      }
    }

    if (ctx && ctx.state !== 'closed') {
      try {
        void ctx.close().catch(() => {});
      } catch {
        // Ignore AudioContext close errors on teardown
      }
    }
  }

  private buildNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * 0.6);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private playTone(
    freqStart: number,
    freqEnd: number,
    duration: number,
    type: OscillatorType,
    gainPeak: number,
    delay = 0
  ): void {
    if (this.muted || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  private playNoiseBurst(duration: number, filterFreq: number, gainPeak: number, q = 1.2): void {
    if (this.muted || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(filterFreq, now);
    filter.Q.value = q;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(now);
    src.stop(now + duration + 0.02);
  }

  updateAmbience(dt: number, active: boolean, fireRatio: number): void {
    if (this.disposed || this.muted || !active || !this.ctx || this.ctx.state !== 'running' || fireRatio < 0.05) {
      return;
    }
    this.crackleCooldown -= dt;
    if (this.crackleCooldown <= 0) {
      this.crackleCooldown = 0.25 + Math.random() * 0.75;
      this.playNoiseBurst(0.045, 2200 + Math.random() * 1800, 0.03 * fireRatio, 3.2);
    }
  }

  playEvents(events: readonly SimEvent[]): void {
    if (this.disposed || this.muted || !this.ctx || events.length === 0) return;

    for (const ev of events) {
      switch (ev.type) {
        case 'harvest':
          if (ev.kind === 'pine') {
            this.playTone(170, 92, 0.11, 'triangle', 0.22);
            this.playNoiseBurst(0.08, 720, 0.12, 1.5);
          } else {
            this.playTone(760, 1180, 0.16, 'sine', 0.16);
            this.playTone(1140, 1520, 0.18, 'triangle', 0.1, 0.035);
          }
          break;
        case 'stoke':
          this.playNoiseBurst(0.24, 520, 0.18, 0.9);
          this.playTone(115, 210, 0.18, 'sine', 0.16);
          break;
        case 'pulse':
          this.playTone(260, 74, 0.34, 'triangle', 0.26);
          this.playTone(520, 980, 0.26, 'sine', 0.12, 0.03);
          this.playNoiseBurst(0.22, 1200, 0.12, 1.1);
          break;
        case 'wisp_banish':
          this.playTone(620, 1320, 0.22, 'sine', 0.16);
          this.playTone(880, 1760, 0.24, 'triangle', 0.11, 0.05);
          break;
        case 'upgrade':
          this.playTone(440, 440, 0.18, 'triangle', 0.16, 0);
          this.playTone(554.37, 554.37, 0.18, 'triangle', 0.16, 0.08);
          this.playTone(659.25, 659.25, 0.32, 'sine', 0.19, 0.16);
          break;
        case 'dawn':
          this.playTone(392, 392, 0.28, 'sine', 0.14, 0);
          this.playTone(493.88, 493.88, 0.3, 'sine', 0.14, 0.11);
          this.playTone(587.33, 587.33, 0.42, 'sine', 0.18, 0.22);
          break;
        case 'damage':
          this.playTone(140, 58, 0.22, 'sawtooth', 0.18);
          break;
        case 'gameover':
          this.playTone(220, 110, 0.55, 'triangle', 0.2);
          break;
      }
    }
  }
}
