/**
 * Restrained procedural Web Audio API studio sound cues:
 * - Soft low-frequency ambient swell during smooth logo appearance
 * - Clean mechanical air-slide as the two halves part into the game
 */
class IntroSoundEngine {
  private ctx: AudioContext | null = null;
  private enabled = true;
  private activeNodes: AudioScheduledSourceNode[] = [];

  private ensureContext(): AudioContext | null {
    if (!this.enabled || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      try {
        this.ctx = new AudioCtx();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  public unlock(): void {
    this.ensureContext();
  }

  public stopAll(): void {
    for (const node of this.activeNodes) {
      try {
        node.stop();
        node.disconnect();
      } catch {
        // already stopped
      }
    }
    this.activeNodes = [];
  }

  private trackNode(node: AudioScheduledSourceNode): void {
    this.activeNodes.push(node);
    node.onended = () => {
      this.activeNodes = this.activeNodes.filter((n) => n !== node);
    };
  }

  public playReveal(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Warm, understated sub-pad swell (73.4Hz D2 + soft octave 146.8Hz)
    const freqs = [73.42, 146.83];
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();

      osc.type = idx === 0 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(f, now);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(180, now);
      filter.frequency.exponentialRampToValueAtTime(420, now + 0.9);
      filter.frequency.exponentialRampToValueAtTime(140, now + 1.8);

      gain.gain.setValueAtTime(0.0008, now);
      gain.gain.linearRampToValueAtTime(idx === 0 ? 0.16 : 0.045, now + 0.72);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 1.85);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      this.trackNode(osc);
      osc.start(now);
      osc.stop(now + 1.9);
    });
  }

  public playSplit(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Subtle soft low click + smooth air glide as left and right halves part
    const clickOsc = ctx.createOscillator();
    const clickGain = ctx.createGain();
    clickOsc.type = 'sine';
    clickOsc.frequency.setValueAtTime(92, now);
    clickOsc.frequency.exponentialRampToValueAtTime(38, now + 0.22);
    clickGain.gain.setValueAtTime(0.001, now);
    clickGain.gain.linearRampToValueAtTime(0.22, now + 0.014);
    clickGain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
    clickOsc.connect(clickGain);
    clickGain.connect(ctx.destination);
    this.trackNode(clickOsc);
    clickOsc.start(now);
    clickOsc.stop(now + 0.36);

    const bufferSize = Math.floor(ctx.sampleRate * 0.65);
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * 0.28;
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.setValueAtTime(1.4, now);
    filter.frequency.setValueAtTime(950, now);
    filter.frequency.exponentialRampToValueAtTime(220, now + 0.6);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.09, now + 0.08);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.64);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    this.trackNode(noise);
    noise.start(now);
    noise.stop(now + 0.66);
  }
}

export const soundEngine = new IntroSoundEngine();
