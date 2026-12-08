// Audio cues. Real samples load from ./audio/ (Quantum Rift 1 assets) when present;
// otherwise every cue falls back to a tiny chiptune synth so the game is never silent.

export type Cue =
  | 'click' | 'hover' | 'open' | 'close' | 'tab' | 'buy' | 'sell' | 'dock' | 'undock' | 'jump' | 'jumpfar' | 'arrive'
  | 'pickup' | 'alert' | 'error' | 'mine' | 'place' | 'scan' | 'lowshield' | 'toast' | 'complete' | 'levelup'
  | 'lock' | 'hail' | 'accept' | 'quest' | 'laser' | 'hit' | 'explode' | 'step' | 'thunder' | 'entry';

// cue -> sample file (relative to ./audio/sfx/)
const FILES: Partial<Record<Cue, string>> = {
  click: 'ui_click.wav', hover: 'ui_hover.wav', open: 'ui_open.wav', close: 'ui_close.wav', tab: 'ui_tab.wav',
  buy: 'ui_buy.wav', sell: 'ui_sell.wav', dock: 'ui_dock.wav', undock: 'ui_undock.wav', jump: 'ui_jump.wav',
  jumpfar: 'jumpfar.wav', arrive: 'ui_arrive.wav', pickup: 'ui_pickup.wav', alert: 'ui_alert.wav', error: 'ui_error.wav',
  lowshield: 'ui_lowshield.wav', toast: 'ui_toast.wav', complete: 'ui_complete.wav', levelup: 'ui_levelup.wav',
  lock: 'ui_lock.wav', hail: 'ui_hail.wav', accept: 'ui_accept.wav', quest: 'ui_quest.wav', scan: 'ui_ping.wav',
};

const AMBIENT: Record<string, string> = { space: 'amb_space.mp3', engine: 'amb_engine.mp3', station: 'amb_station.mp3' };
export const RADIO_STATIONS = [
  { id: 'wave-function-collapse', name: 'Wave Function Collapse', tracks: 9 },
  { id: 'qvri', name: "QVRI Que'vari Radio", tracks: 4 },
  { id: 'interdimensional', name: 'Interdimensional Radio', tracks: 7 },
  { id: 'signal-superposition', name: 'Signal Superposition Radio', tracks: 6 },
  { id: 'super-idol', name: 'Super-Idol Radio', tracks: 8 },
];
export const MUSIC_TRACKS = ['music_login31.mp3', 'music_login.mp3', 'music_login33.mp3'];

// synth fallback recipes: [startFreq, endFreq, duration, wave, volume]
const SYNTH: Record<Cue, [number, number, number, OscillatorType, number]> = {
  click: [880, 660, 0.05, 'square', 0.12], hover: [1200, 1200, 0.02, 'square', 0.05], open: [440, 880, 0.12, 'square', 0.12],
  close: [880, 440, 0.12, 'square', 0.12], tab: [660, 660, 0.04, 'square', 0.1], buy: [523, 1046, 0.18, 'square', 0.14],
  sell: [1046, 1568, 0.18, 'triangle', 0.16], dock: [220, 110, 0.5, 'sawtooth', 0.12], undock: [110, 330, 0.5, 'sawtooth', 0.12],
  jump: [80, 1600, 1.2, 'sawtooth', 0.14], jumpfar: [60, 2400, 1.8, 'sawtooth', 0.14], arrive: [1600, 200, 0.8, 'triangle', 0.14],
  pickup: [660, 1320, 0.07, 'square', 0.1], alert: [880, 440, 0.3, 'square', 0.14], error: [200, 120, 0.2, 'square', 0.14],
  mine: [140, 90, 0.06, 'square', 0.12], place: [300, 200, 0.05, 'square', 0.12], scan: [1800, 900, 0.35, 'sine', 0.14],
  lowshield: [440, 330, 0.4, 'square', 0.12], toast: [990, 990, 0.06, 'triangle', 0.1], complete: [523, 1568, 0.4, 'triangle', 0.14],
  levelup: [392, 1568, 0.6, 'square', 0.12], lock: [1400, 1400, 0.08, 'square', 0.1], hail: [700, 900, 0.25, 'triangle', 0.12],
  accept: [700, 1400, 0.12, 'square', 0.12], quest: [523, 784, 0.3, 'triangle', 0.12], laser: [1800, 300, 0.14, 'sawtooth', 0.09],
  hit: [300, 60, 0.15, 'square', 0.14], explode: [120, 30, 0.7, 'sawtooth', 0.2], step: [90, 70, 0.03, 'triangle', 0.05],
  thunder: [60, 25, 1.4, 'sawtooth', 0.22], entry: [50, 200, 2.5, 'sawtooth', 0.12],
};

class AudioSys {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private buffers = new Map<string, AudioBuffer | null>();
  private music: HTMLAudioElement | null = null;
  private ambient = new Map<string, HTMLAudioElement>();
  volume = 0.7;
  musicVolume = 0.35;
  muted = false;
  base = './audio/';

  /** Must be called from a user gesture. */
  unlock() {
    if (this.ctx) {
      this.ctx.resume();
      return;
    }
    this.ctx = new AudioContext();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(this.ctx.destination);
    for (const f of Object.values(FILES)) this.load('sfx/' + f!);
  }

  private async load(path: string) {
    if (this.buffers.has(path) || !this.ctx) return;
    this.buffers.set(path, null);
    try {
      const res = await fetch(this.base + path);
      if (!res.ok) return;
      const data = await res.arrayBuffer();
      // Git LFS pointer files are tiny text files: skip them
      if (data.byteLength < 400) return;
      this.buffers.set(path, await this.ctx.decodeAudioData(data));
    } catch {
      /* fall back to synth */
    }
  }

  play(cue: Cue, vol = 1, pitch = 1) {
    if (!this.ctx || this.muted) return;
    const f = FILES[cue];
    const buf = f ? this.buffers.get('sfx/' + f) : null;
    if (buf) {
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = pitch;
      const g = this.ctx.createGain();
      g.gain.value = vol;
      src.connect(g).connect(this.master);
      src.start();
      return;
    }
    const [f0, f1, dur, wave, v] = SYNTH[cue];
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    o.type = wave;
    o.frequency.setValueAtTime(f0 * pitch, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1 * pitch), t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(v * vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private makeLoop(file: string, vol: number): HTMLAudioElement {
    const a = new Audio(this.base + file);
    a.loop = true;
    a.volume = vol;
    return a;
  }

  playMusic(index = 0) {
    if (this.muted) return;
    const file = 'music/' + MUSIC_TRACKS[index % MUSIC_TRACKS.length];
    if (this.music?.src.endsWith(file)) return;
    this.music?.pause();
    this.music = this.makeLoop(file, this.musicVolume);
    this.music.play().catch(() => (this.music = null));
  }

  setAmbient(name: 'space' | 'engine' | 'station' | null) {
    for (const [k, a] of this.ambient) if (k !== name) a.pause();
    if (!name || this.muted) return;
    let a = this.ambient.get(name);
    if (!a) {
      a = this.makeLoop('sfx/' + AMBIENT[name], 0.25);
      this.ambient.set(name, a);
    }
    a.play().catch(() => {});
  }

  /** Ship radio: -1 = off, else index into RADIO_STATIONS. */
  radio = -1;
  private radioBag: number[] = [];

  /** Cycle off -> station 1 -> ... -> off. Returns the label to show. */
  radioNext(): string {
    this.radio = this.radio + 1 >= RADIO_STATIONS.length ? -1 : this.radio + 1;
    this.radioBag = [];
    if (this.radio < 0) {
      this.music?.pause();
      this.music = null;
      return 'RADIO OFF';
    }
    this.radioTrack();
    return 'RADIO  ' + RADIO_STATIONS[this.radio].name.toUpperCase();
  }

  startRadio(index = 0) {
    if (this.radio === index && this.music && !this.music.paused) return;
    this.radio = index;
    this.radioBag = [];
    this.radioTrack();
  }

  private radioTrack() {
    if (this.radio < 0 || this.muted) return;
    const st = RADIO_STATIONS[this.radio];
    if (!this.radioBag.length) {
      this.radioBag = Array.from({ length: st.tracks }, (_, i) => i + 1);
      // album stations play in order, the rest shuffle
      if (st.id !== 'super-idol') for (let i = this.radioBag.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [this.radioBag[i], this.radioBag[j]] = [this.radioBag[j], this.radioBag[i]]; }
    }
    const n = this.radioBag.shift()!;
    this.music?.pause();
    const a = new Audio(`${this.base}radio/${st.id}/${String(n).padStart(2, '0')}.mp3`);
    a.volume = this.musicVolume;
    a.onended = () => this.radioTrack();
    this.music = a;
    a.play().catch(() => {});
  }

  // ---- synthesised wind: looped noise through a wandering band-pass, louder in storms and up high ----
  private wind: { gain: GainNode; filter: BiquadFilterNode } | null = null;
  private windT = 0;
  /** level 0..1 (0 silences it). Call every frame on planets; call with 0 when leaving. */
  setWind(level: number, dt = 0.016) {
    if (!this.ctx) return;
    if (!this.wind) {
      if (level <= 0) return;
      const len = this.ctx.sampleRate * 2;
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = buf.getChannelData(0);
      let b = 0;
      for (let i = 0; i < len; i++) {
        b = 0.97 * b + 0.03 * (Math.random() * 2 - 1); // soften white noise toward brown
        d[i] = b * 3;
      }
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 400;
      filter.Q.value = 0.8;
      const gain = this.ctx.createGain();
      gain.gain.value = 0;
      src.connect(filter).connect(gain).connect(this.master);
      src.start();
      this.wind = { gain, filter };
    }
    this.windT += dt;
    const gust = 0.75 + 0.25 * Math.sin(this.windT * 0.7) * Math.sin(this.windT * 0.23 + 1);
    const target = this.muted ? 0 : Math.max(0, Math.min(1, level)) * 0.5 * gust;
    const g = this.wind.gain.gain;
    g.value += (target - g.value) * Math.min(1, dt * 2);
    this.wind.filter.frequency.value = 260 + 420 * gust + 300 * level;
  }

  /** Apply new volumes from the settings menu. */
  setVolumes(fx: number, music: number) {
    this.volume = fx;
    this.musicVolume = music;
    if (this.master && !this.muted) this.master.gain.value = fx;
    if (this.music) this.music.volume = music;
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : this.volume;
    if (this.muted) {
      this.music?.pause();
      for (const a of this.ambient.values()) a.pause();
    } else if (this.music) this.music.play().catch(() => {});
    else if (this.radio >= 0) this.radioTrack();
    return this.muted;
  }
}

export const audio = new AudioSys();
