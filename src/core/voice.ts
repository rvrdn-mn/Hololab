// Voice commands via the Web Speech API (Chrome). Push-to-talk (hold V) or always-on.
// Note: Chrome sends the audio to its speech service; everything else in Holo Lab is local.

export interface VoiceCommand {
  name: string;
  arg?: string;
}

/** Phrase table: first match wins, longer phrases first. */
const PHRASES: [RegExp, VoiceCommand][] = [
  [/\bload (the )?engine\b/, { name: 'load', arg: 'engine' }],
  [/\bload (the )?drone\b/, { name: 'load', arg: 'drone' }],
  [/\bload (the )?watch\b/, { name: 'load', arg: 'watch' }],
  [/\bdraw(ing)? mode\b/, { name: 'mode', arg: 'draw' }],
  [/\bexplode mode\b/, { name: 'mode', arg: 'explode' }],
  [/\binspect mode\b/, { name: 'mode', arg: 'inspect' }],
  [/\b(rotate|turn|spin) (it )?(to the )?left\b/, { name: 'turn', arg: 'left' }],
  [/\b(rotate|turn|spin) (it )?(to the )?right\b/, { name: 'turn', arg: 'right' }],
  [/\b(rotate|turn|tilt) (it )?up\b/, { name: 'turn', arg: 'up' }],
  [/\b(rotate|turn|tilt) (it )?down\b/, { name: 'turn', arg: 'down' }],
  [/\breset (the )?view\b/, { name: 'resetView' }],
  [/\bzoom in\b/, { name: 'zoomIn' }],
  [/\bzoom out\b/, { name: 'zoomOut' }],
  [/\b(re ?build|rebuilt|assemble)\b/, { name: 'rebuild' }],
  [/\bexplo(de|sion)\b/, { name: 'explode' }],
  [/\b(eraser|rub out)\b/, { name: 'eraser' }],
  [/\b(clear|erase (it )?all|wipe)\b/, { name: 'clear' }],
  [/\bundo\b/, { name: 'undo' }],
  [/\bredo\b/, { name: 'redo' }],
  [/\bsave\b/, { name: 'save' }],
  [/\b(rotate|spin)\b/, { name: 'rotate' }],
  [/\b(all|more|show( the)?|list( of)?) models?\b|\bmodel list\b/, { name: 'models' }],
  [/\binventory\b/, { name: 'inventory' }],
  [/\b(freeze|unfreeze)\b/, { name: 'freeze' }],
  [/\bslice\b/, { name: 'slice' }],
  [/\b(run|stop)\b/, { name: 'run' }],
  [/\bsnap ?shot\b/, { name: 'snapshot' }],
  [/\brecord\b/, { name: 'record' }],
  [/\bre ?cent(er|re)\b/, { name: 'recenter' }],
  [/\bcalibrate\b/, { name: 'calibrate' }],
  [/\bhelp\b/, { name: 'help' }],
];

/** A model that can be asked for by name ("load the ball bearing"). */
export interface NamedModel {
  id: string;
  name: string;
}

const words = (text: string): string[] =>
  text
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ') // "Camera lens (50 mm prime)" is spoken as "camera lens"
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter((w) => w && w !== 'the' && w !== 'a' && w !== 'model');

/**
 * The model a spoken name refers to: every spoken word must be in the model's name, and the
 * closest name wins. Two equally close names give null, so "load the motor" never guesses.
 */
export function matchModel(spoken: string, models: readonly NamedModel[]): NamedModel | null {
  const said = words(spoken);
  if (!said.length) return null;
  let best: NamedModel | null = null;
  let bestExtra = Infinity;
  let tie = false;
  for (const m of models) {
    const name = words(m.name);
    if (!said.every((w) => name.includes(w))) continue;
    const extra = name.length - said.length;
    if (extra < bestExtra) {
      best = m;
      bestExtra = extra;
      tie = false;
    } else if (extra === bestExtra) tie = true;
  }
  return tie ? null : best;
}

export function parseVoice(transcript: string, models: readonly NamedModel[] = []): VoiceCommand | null {
  const text = transcript.toLowerCase().trim();
  for (const [re, cmd] of PHRASES) if (re.test(text)) return cmd;
  // "load <name>" for anything on the Models shelf. Checked last so no fixed phrase is shadowed.
  const load = /\b(?:load|open|show)\s+(.+)$/.exec(text);
  const model = load ? matchModel(load[1]!, models) : null;
  return model ? { name: 'load', arg: model.id } : null;
}

interface RecognitionLike extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
}

export type VoiceState = 'unsupported' | 'off' | 'listening' | 'blocked';

export class Voice {
  state: VoiceState = 'off';
  alwaysOn = false;
  onCommand: (cmd: VoiceCommand, transcript: string) => void = () => {};
  /** Called for every phrase, recognised or not, so the HUD can show what was heard. */
  onHeard: (transcript: string, final: boolean, known: boolean) => void = () => {};
  onState: (state: VoiceState) => void = () => {};
  /** The models that can be loaded by name. Asked at each phrase, so the list is always current. */
  models: () => readonly NamedModel[] = () => [];

  private rec: RecognitionLike | null = null;
  private want = false;

  constructor() {
    const w = window as unknown as { SpeechRecognition?: new () => RecognitionLike; webkitSpeechRecognition?: new () => RecognitionLike };
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) {
      this.state = 'unsupported';
      return;
    }
    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = 'en-US';
    rec.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i]!;
        const transcript = r[0]!.transcript.trim();
        if (!transcript) continue;
        const cmd = r.isFinal ? parseVoice(transcript, this.models()) : null;
        this.onHeard(transcript, r.isFinal, !!cmd);
        if (cmd) this.onCommand(cmd, transcript);
      }
    };
    rec.onend = () => {
      // Chrome ends recognition after a pause; keep it alive while wanted.
      if (this.want) {
        try {
          rec.start();
          return;
        } catch {
          /* fall through */
        }
      }
      this.setState(this.state === 'blocked' ? 'blocked' : 'off');
    };
    rec.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        this.want = false;
        this.setState('blocked');
      }
    };
    this.rec = rec;
  }

  get supported(): boolean {
    return this.state !== 'unsupported';
  }

  private setState(s: VoiceState): void {
    if (s === this.state) return;
    this.state = s;
    this.onState(s);
  }

  listen(on: boolean): void {
    if (!this.rec) return;
    if (on === this.want) return;
    this.want = on;
    if (on) {
      try {
        this.rec.start();
        this.setState('listening');
      } catch {
        /* already started */
      }
    } else {
      this.rec.stop();
      this.setState('off');
    }
  }

  toggleAlwaysOn(): boolean {
    this.alwaysOn = !this.alwaysOn;
    this.listen(this.alwaysOn);
    return this.alwaysOn;
  }
}
