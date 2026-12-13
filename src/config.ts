// Shared constants: palette, the virtual workspace camera, and gesture tuning.

export const PALETTE = {
  bg: 0x05080d,
  cyan: 0x3fe0ff,
  amber: 0xffb547,
  red: 0xff4d5e,
  white: 0xffffff,
} as const;

export const CSS = {
  bg: '#05080D',
  cyan: '#3FE0FF',
  amber: '#FFB547',
  red: '#FF4D5E',
  text: 'rgba(255,255,255,0.85)',
} as const;

/**
 * The workspace: the model sits at the origin, the user looks down -z from
 * (0, 0, camZ). Mono sources map the camera image onto this frustum so a
 * fingertip lands on screen where the mirrored image shows it.
 */
export const VIEW = {
  camZ: 0.95,
  fov: 42,
  near: 0.02,
  far: 30,
  /** Scene depth of a hand held far from / close to the screen (mono depth range). */
  zFar: 0.2,
  zNear: -0.28,
} as const;

/** Gesture thresholds. Distances are in palm widths unless noted. */
export const TUNING = {
  // The spec's 0.25 / 0.35 proved too tight with a real webcam (touching fingertips read
  // 0.2–0.3 because landmarks sit inside the fingertip), so both are a little wider.
  pinchOn: 0.33,
  pinchOff: 0.46,
  /** Index tip must stay this far from the palm centre for a pinch (rules out fists). */
  pinchIndexReach: 0.6,
  /**
   * Fingertips within this many palm widths of the palm centre count as curled into a
   * fist. The spec's 0.3 is unreachable with joint-centre landmarks (a tight fist reads
   * 0.55–0.75), so the default is wider and pairs with a finger-curl test.
   */
  fistRadius: 0.9,
  /** tip-to-wrist / pip-to-wrist ratios. */
  curlExtended: 1.15,
  curlCurled: 1.0,
  confirmFrames: 3,
  swipeSpeed: 1.15, // m/s (0.9 fired on ordinary quick hand movements)
  swipeCooldown: 1.0, // s
  flickSpeed: 1.1, // m/s
  pointHoldTime: 1.0, // s
  pointStillSpeed: 0.12, // m/s
  pointStillRadius: 0.035, // m
  palmUpTime: 0.5, // s
  palmUpDot: 0.6,
  doublePinchGap: 0.35, // s between the two pinches
  doublePinchMaxHold: 0.3, // s each pinch may last
  /**
   * Hand travel (m) that takes explode from 0 to 100 %: about half the width of the camera
   * view. Opening the hands further, towards the full width, magnifies the exploded model.
   */
  spreadRange: 0.3,
  /** Both open hands must be slower than this (m/s) for the explode gesture to start. */
  spreadStartSpeed: 0.3,
  /** Frames (about 30 a second) the two open hands must be seen, steady, before explode starts. */
  spreadStartFrames: 6,
  /** Gap (m, palm centre to palm centre) at which two hands count as together: model fully rebuilt. */
  spreadClosedGap: 0.14,
  /** Hand distance change (m) ignored before the explode follows, and needed to reverse it. */
  spreadSlack: 0.03,
  /** Per-frame hand movement (m) treated as tracker wobble when turning the model. */
  orbitDeadband: 0.0012,
  /** Frames ignored right after a fist closes (the palm jumps as the fingers curl). */
  orbitSettleFrames: 4,
  /** Frames of turning taken back when a fist or pinch opens (the palm jumps as it opens). */
  orbitReleaseUndo: 3,
  /** A little slack at 100 % (as a share of spreadRange), so it is easy to stop at a plain full explode. */
  overDetent: 0.15,
  /** How much the fully opened gesture enlarges the exploded model. */
  overZoom: 2.2,
  grabRadius: 0.11, // m (world)
  /** The spec's 5 cm was hard to hit with webcam hands (the pinch point wobbles), so a little wider. */
  snapRadius: 0.065, // m (world)
  handLostGrace: 0.25, // s
} as const;

export const SPRING = { stiffness: 120, damping: 14, staggerMs: 30 } as const;

// Bloom only catches the brightest glints: the models are solid, lit objects, and a lower
// threshold put a hazy hologram glow over every bright metal face. (The first version, 1.2 / 0.4 / 0.2,
// also washed the model out to white and
// turned every bright edge into a flare.)
export const BLOOM = { strength: 0.15, radius: 0.3, threshold: 2.0 } as const;

export const MAX_TRIANGLES = 150_000;
