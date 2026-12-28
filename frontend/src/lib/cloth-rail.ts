/**
 * Draws clothes on a rail that slides sideways. The one in the middle faces you, and the others are turned like
 * clothes in a closet. Each hangs from its hook as cloth: it swings, trails behind and ripples as the rail moves.
 */
export interface Piece {
  id: number;
  url: string;
  stands: boolean;
  /** Hangs from clips instead of a hanger. */
  clips: boolean;
  /** How much the fabric moves, from 0 to 1. */
  soft: number;
  faded: boolean;
}

export interface Look {
  /** "closet" is one large rail. "row" is one of several under each other, "low" a shelf for things that stand. */
  kind: "closet" | "row" | "low";
  /** The height of a hung picture, as a part of the rail's height. */
  fit: number;
}

/** How far a finger moves for the next piece. */
export const PITCH = 38;
/** How far clothes may hang below their rail. */
export const HEM = 28;

/** Room for the hooks, above the rail. */
const LIFT = 6;

const PICTURE = { width: 640, height: 900, hook: 26 }; // as in backend/app/shown.py
const LOW = { width: 640, height: 560 };
const DISTANCE = 900; // of the eye, in pixels
const SPARE = 36; // textures kept besides those in view, so a jump along the rail finds its clothes ready

interface Hanging {
  texture: WebGLTexture | HTMLCanvasElement;
  url: string;
  born: number;
}

/** How one piece moves. Angles are in radians; `x` is where it was. */
interface Motion { x: number; swing: number; swingSpeed: number; trail: number; trailSpeed: number; ripple: number; seen: number }

/** Everything the drawing needs to know about one piece. */
interface Pose { x: number; depth: number; turn: number; light: number; alpha: number; away: number; motion: Motion; piece: Piece }

interface Frame { width: number; height: number; w: number; h: number; top: number; time: number }

interface Painter {
  readonly canvas: HTMLCanvasElement;
  readonly working: boolean;
  load(picture: HTMLCanvasElement): WebGLTexture | HTMLCanvasElement;
  drop(texture: WebGLTexture | HTMLCanvasElement): void;
  clear(frame: Frame, scale: number): void;
  draw(texture: WebGLTexture | HTMLCanvasElement, pose: Pose, frame: Frame): void;
  end(): void;
}

export class ClothRail {
  private pieces: (Piece | null)[] = [];
  private readonly hanging = new Map<number, Hanging>();
  private readonly motions = new Map<number, Motion>();
  private readonly painter: Painter;
  private readonly still = matchMedia("(prefers-reduced-motion: reduce)");
  private width = 0;
  private height = 0;
  private textureWidth = 0;
  private frame = 0;
  private before = 0;
  private time = 0;
  private lastPlace = -1;
  private arrival: number | null = null; // when they started to come in
  private asked = 0; // when they were first allowed to be seen
  private readonly unpacked = new Map<string, ImageBitmap | null>(); // null while a picture is on its way
  private open = false;

  /** `place` tells which piece is in the middle, also in between two. */
  constructor(private readonly host: HTMLElement, private readonly look: Look, private readonly place: () => number) {
    this.painter = Mesh.create(() => this.restart()) ?? new Flat();
    const { canvas } = this.painter;
    canvas.style.cssText = `position:absolute;left:0;top:${-LIFT}px;pointer-events:none`;
    canvas.setAttribute("aria-hidden", "true");
    host.append(canvas);
  }

  set(pieces: (Piece | null)[]) {
    this.pieces = pieces;
    const ids = new Set(pieces.map((piece) => piece?.id));
    for (const id of [...this.hanging.keys()]) if (!ids.has(id)) this.forget(id);
    this.wake();
  }

  /** Lets the clothes be seen, either at once or by sliding in along the rail. */
  show(sliding: boolean) {
    if (this.open) return;
    this.open = true;
    this.asked = performance.now();
    this.arrival = sliding && !this.still.matches ? Infinity : null; // until the first ones are ready
    this.wake();
  }

  resize() {
    this.width = this.host.clientWidth;
    this.height = this.host.clientHeight;
    const { w } = this.sizes();
    const wanted = Math.round(Math.min(PICTURE.width, Math.max(160, w * this.scale())));
    if (Math.abs(wanted / (this.textureWidth || 1) - 1) > 0.15) {
      this.textureWidth = wanted;
      for (const id of [...this.hanging.keys()]) this.forget(id);
    }
    this.motions.clear();
    this.wake();
  }

  wake() {
    if (this.frame) return;
    this.before = 0;
    this.frame = requestAnimationFrame(this.tick);
  }

  destroy() {
    cancelAnimationFrame(this.frame);
    this.frame = -1;
    for (const id of [...this.hanging.keys()]) this.forget(id);
    for (const picture of this.unpacked.values()) picture?.close();
    this.unpacked.clear();
    this.painter.end();
    this.painter.canvas.remove();
  }

  /** How wide the piece in the middle is, and how far the next ones are, for finding what was tapped. */
  sizes() {
    const { kind, fit } = this.look;
    if (kind === "low") {
      const h = this.height - 12;
      const w = Math.min((h * LOW.width) / LOW.height, 190);
      return { w, h: (w * LOW.height) / LOW.width, gap: w * 0.74, step: Math.max(24, w * 0.4) };
    }
    const ratio = PICTURE.width / PICTURE.height;
    const h = Math.min(this.height * fit, kind === "closet" ? (this.width * 0.68) / ratio : Infinity);
    const w = h * ratio;
    return kind === "closet" ? { w, h, gap: w * 0.48, step: Math.max(18, w * 0.09) } : { w, h, gap: w * 0.6, step: Math.max(17, w * 0.12) };
  }

  /** Which piece is at `x` pixels from the middle, counted from the one in the middle. */
  at(x: number): number {
    const { gap, step } = this.sizes();
    const away = Math.abs(x);
    return away < gap * 0.72 ? 0 : Math.sign(x) * Math.max(1, Math.round((away - gap) / step) + 1);
  }

  private scale = () => Math.min(2, window.devicePixelRatio || 1);

  private restart() {
    this.hanging.clear();
    this.wake();
  }

  private forget(id: number) {
    const known = this.hanging.get(id);
    if (known) this.painter.drop(known.texture);
    this.hanging.delete(id);
  }

  private readonly tick = (now: number) => {
    this.frame = 0;
    if (!this.width || !this.height || !this.painter.working) return;
    const seconds = this.before ? Math.min(0.05, (now - this.before) / 1000) : 1 / 60;
    this.before = now;
    this.time += seconds;
    const place = this.place();
    const { w, h, gap, step } = this.sizes();
    const low = this.look.kind === "low";
    const around = Math.ceil((this.width / 2 + w * 0.3 - gap) / step) + 1;

    const poses: Pose[] = [];
    const sliding = Math.abs(place - this.lastPlace) > 0.05;
    let busy = this.arrival !== null || place !== this.lastPlace;
    this.lastPlace = place;
    const near = this.near(place, around);
    if (this.fetch(near, now, sliding)) busy = true;
    let coming = 0;
    if (this.arrival === Infinity && (now - this.asked > 1500 || near.every((n) => this.hanging.has(this.pieces[n]?.id ?? 0)))) this.arrival = now;
    if (this.arrival !== null) {
      const part = Math.min(1, Math.max(0, now - this.arrival) / 1100);
      coming = this.arrival === Infinity ? this.width * 2 : this.width * (1 - part) ** 3;
      if (part === 1) this.arrival = null;
    }
    if (this.open) {
      for (const n of near) {
        const piece = this.pieces[n];
        const hung = piece && this.hanging.get(piece.id);
        if (!piece || !hung) continue;
        const away = n - place;
        const far = Math.abs(away);
        if (far > around) continue;
        const near1 = Math.min(1, far);
        const turned = near1 * near1 * (3 - 2 * near1);
        const x = Math.sign(away) * (turned * gap + Math.max(0, far - 1) * step) + coming;
        const motion = this.move(piece, x / w, seconds);
        const shown = Math.min(1, (now - hung.born) / 90);
        if (shown < 1 || !this.rests(motion)) busy = true;
        poses.push({
          x, motion, piece, away: far,
          depth: -turned * w * 0.24,
          turn: -Math.sign(away) * turned * (low ? 0.62 : this.look.kind === "closet" ? 1.2 : 1.08),
          light: 1 - turned * 0.08 - Math.min(0.2, Math.max(0, far - 1) * 0.025),
          alpha: shown * (piece.faded ? 0.45 : 1),
        });
      }
    }
    const frame = { width: this.width, height: this.height + LIFT + (low ? 0 : HEM), w, h, top: LIFT + (low ? this.height - 8 - h : 0), time: this.time };
    this.painter.clear(frame, this.scale());
    for (const pose of poses.sort((a, b) => b.away - a.away)) {
      const hung = this.hanging.get(pose.piece.id);
      if (hung) this.painter.draw(hung.texture, pose, frame);
    }
    if (busy) this.frame = requestAnimationFrame(this.tick);
  };

  /** What may be seen, nearest first. */
  private near(place: number, around: number): number[] {
    const middle = Math.round(place);
    const found: number[] = [];
    for (let by = 0; by <= around + 1; by++) {
      if (this.pieces[middle + by]) found.push(middle + by);
      if (by > 0 && this.pieces[middle - by]) found.push(middle - by);
    }
    return found;
  }

  /** Gets pictures ready to draw, a few at a time so the rail keeps sliding. True while there is more to do. */
  private fetch(near: number[], now: number, sliding: boolean): boolean {
    let room = sliding ? 5 : 3;
    if (this.unpacked.size >= 24) {
      // Pictures that went by before they were drawn make room for others.
      const urls = new Set(near.map((n) => this.pieces[n]?.url));
      for (const [url, picture] of this.unpacked) {
        if (!picture || urls.has(url)) continue;
        picture.close();
        this.unpacked.delete(url);
      }
    }
    const wanted = new Set<number>();
    // What comes next is made ready too, one at a time while the rail is still.
    const middle = near[0] ?? 0;
    const beside = Array.from({ length: SPARE }, (_, n) => middle + (n % 2 ? 1 : -1) * (Math.ceil(near.length / 2) + (n >> 1)));
    for (const n of sliding ? near : [...near, ...beside]) {
      const piece = this.pieces[n];
      if (!piece) continue;
      if (wanted.size >= near.length) room = Math.min(room, 1);
      wanted.add(piece.id);
      const known = this.hanging.get(piece.id);
      if (known?.url === piece.url) continue;
      const image = this.unpacked.get(piece.url);
      if (!image) {
        if (image === undefined && this.unpacked.size < 24) void this.unpack(piece.url);
        continue;
      }
      if (room-- <= 0) return true;
      const texture = this.painter.load(dress(image, piece, this.look.kind === "low", this.textureWidth));
      image.close();
      this.unpacked.delete(piece.url);
      if (known) this.painter.drop(known.texture);
      this.hanging.set(piece.id, { texture, url: piece.url, born: known?.born ?? (sliding || this.arrival !== null ? 0 : now) });
    }
    for (const id of [...this.hanging.keys()]) {
      if (this.hanging.size <= wanted.size + SPARE) break;
      if (!wanted.has(id)) this.forget(id);
    }
    return false;
  }

  /** Unpacks a picture beside the page's own work, so the rail doesn't stop for it. */
  private async unpack(url: string) {
    this.unpacked.set(url, null);
    try {
      const answer = await fetch(url);
      if (!answer.ok) throw new Error(url);
      const picture = await createImageBitmap(await answer.blob());
      if (this.frame === -1) return picture.close();
      this.unpacked.set(url, picture);
      this.wake();
    } catch {
      setTimeout(() => this.unpacked.delete(url), 4000); // then it's tried again when the rail moves
    }
  }

  /** `x` is in widths of a piece, so large and small rails move alike. */
  private move(piece: Piece, x: number, seconds: number): Motion {
    let motion = this.motions.get(piece.id);
    if (!motion || this.time - motion.seen > 0.2) {
      motion = { x, swing: 0, swingSpeed: 0, trail: 0, trailSpeed: 0, ripple: 0, seen: this.time };
      this.motions.set(piece.id, motion);
    }
    const speed = (x - motion.x) / seconds;
    motion.x = x;
    motion.seen = this.time;
    if (this.still.matches || piece.stands) return motion;
    const pushed = -0.3 * Math.tanh(speed * 0.4);
    const steps = Math.max(1, Math.round(seconds * 120));
    const dt = seconds / steps;
    for (let n = 0; n < steps; n++) {
      const pull = (pushed - motion.swing) * 62 - motion.swingSpeed * 3.4;
      motion.swingSpeed += pull * dt;
      motion.swing += motion.swingSpeed * dt;
      motion.trailSpeed += (-motion.trail * 46 - motion.trailSpeed * 3 - pull * 0.5 * piece.soft) * dt;
      motion.trail = Math.max(-0.45, Math.min(0.45, motion.trail + motion.trailSpeed * dt));
    }
    const wind = Math.min(1, Math.abs(speed) * 0.3 + Math.abs(motion.swingSpeed) * 0.35) * piece.soft;
    motion.ripple += (wind - motion.ripple) * Math.min(1, seconds * (wind > motion.ripple ? 10 : 2.6));
    return motion;
  }

  private rests = (motion: Motion) =>
    Math.abs(motion.swing) + Math.abs(motion.trail) < 0.003 && Math.abs(motion.swingSpeed) + Math.abs(motion.trailSpeed) < 0.02 && motion.ripple < 0.01;
}

// --- What is drawn on a piece's own small canvas: its hanger and its picture ---

const HOOK = "M297 36A25 25 0 1 1 334 42Q320 52 320 74V124";

/** Clothes on their hanger. On a low shelf, what stands there fills its room. */
function dress(image: ImageBitmap, piece: Piece, low: boolean, width: number): HTMLCanvasElement {
  const size = low ? LOW : PICTURE;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = Math.round((width * size.height) / size.width);
  const pen = canvas.getContext("2d");
  if (!pen) return canvas;
  pen.scale(width / size.width, width / size.width);
  pen.imageSmoothingQuality = "high";
  if (low) {
    const box = filled(image);
    const scale = Math.min((size.width - 24) / box.width, (size.height - 8) / box.height);
    pen.drawImage(image, box.x, box.y, box.width, box.height, (size.width - box.width * scale) / 2, size.height - box.height * scale, box.width * scale, box.height * scale);
    return canvas;
  }
  if (piece.stands) {
    pen.drawImage(image, 0, 0, size.width, size.height);
    return canvas;
  }
  const line = (path: string, color: string, thickness: number) => {
    pen.strokeStyle = color;
    pen.lineWidth = thickness;
    pen.stroke(new Path2D(path));
  };
  pen.lineCap = "round";
  line(HOOK, "#7f858c", 7);
  if (!piece.clips) {
    // Only the neck of the hanger. Its arms are inside the clothes.
    const neck = "M296 172Q302 124 320 120Q338 124 344 172Z";
    pen.fillStyle = "#a9794d";
    pen.fill(new Path2D(neck));
    line(neck, "#7b5230", 2);
  }
  pen.drawImage(image, 0, 0, size.width, size.height);
  if (piece.clips) {
    line("M222 126H418", "#7f858c", 9);
    line("M222 124H418", "#e6eaee", 3);
    for (const x of [225, 389]) {
      const metal = pen.createLinearGradient(x, 0, x + 26, 0);
      metal.addColorStop(0, "#8d9299");
      metal.addColorStop(0.4, "#eef1f4");
      metal.addColorStop(1, "#7c8188");
      pen.fillStyle = metal;
      pen.fillRect(x, 118, 26, 50);
      pen.lineWidth = 1.5;
      pen.strokeStyle = "#5d6268";
      pen.strokeRect(x, 118, 26, 50);
    }
  }
  return canvas;
}

/** The part of a picture that isn't empty. */
function filled(image: ImageBitmap) {
  const [across, down] = [64, 90];
  const { width, height } = image;
  const canvas = document.createElement("canvas");
  canvas.width = across;
  canvas.height = down;
  const pen = canvas.getContext("2d", { willReadFrequently: true });
  let [left, top, right, bottom] = [across, down, 0, 0];
  if (pen) {
    pen.drawImage(image, 0, 0, across, down);
    const { data } = pen.getImageData(0, 0, across, down);
    for (let n = 0; n < across * down; n++) {
      if ((data[n * 4 + 3] ?? 0) < 12) continue;
      const [x, y] = [n % across, Math.floor(n / across)];
      [left, top, right, bottom] = [Math.min(left, x), Math.min(top, y), Math.max(right, x + 1), Math.max(bottom, y + 1)];
    }
  }
  if (right <= left) return { x: 0, y: 0, width, height };
  return { x: (left / across) * width, y: (top / down) * height, width: ((right - left) / across) * width, height: ((bottom - top) / down) * height };
}

// --- Cloth, as a fine net of points that a graphics chip bends ---

const [ACROSS, DOWN] = [16, 24];

const BEND = `#version 300 es
in vec2 at;
uniform vec2 view, size, shift;
uniform float x, depth, turn, swing, trail, ripple, drape, time, phase, pivot, top, stands;
out vec2 spot;
out float shine;
void main() {
  spot = at;
  vec2 p = vec2((at.x - 0.5) * size.x, (at.y - pivot) * size.y);
  float hang = (1.0 - stands) * clamp((at.y - 0.2) / 0.8, 0.0, 1.0);
  // Folds that a turned piece always has, and ripples that run down while it moves.
  float fold = at.x * 12.0 + phase + 0.9 * sin(at.y * 4.0 + phase);
  float run = at.y * 8.0 - time * 9.0 + at.x * 5.0 + phase;
  float z = size.x * hang * (drape * 0.035 * sin(fold) + ripple * 0.06 * sin(run));
  p.x += size.x * hang * ripple * 0.022 * sin(run + 1.0);
  shine = hang * (drape * 0.30 * cos(fold) + ripple * 0.34 * cos(run));
  vec2 q = vec2(p.x * cos(turn) + z * sin(turn), -p.x * sin(turn) + z * cos(turn) + depth);
  // It swings along the rail, and the hem trails behind.
  float angle = (1.0 - stands) * (swing + trail * hang * hang);
  q.x += p.y * sin(angle);
  p.y *= cos(angle);
  float w = (${DISTANCE}.0 - q.y) / ${DISTANCE}.0;
  vec2 hook = vec2(view.x * 0.5, top + pivot * size.y);
  vec2 s = hook + (vec2(q.x + x, p.y)) / w + shift;
  gl_Position = vec4((s.x / view.x * 2.0 - 1.0) * w, (1.0 - s.y / view.y * 2.0) * w, 0.0, w);
}`;

const COLOR = `#version 300 es
precision mediump float;
in vec2 spot;
in float shine;
uniform sampler2D cloth;
uniform float light, alpha, shadow;
out vec4 color;
void main() {
  if (shadow > 0.0) {
    color = vec4(0.11, 0.04, 0.06, 1.0) * texture(cloth, spot, 3.0).a * alpha * shadow;
    return;
  }
  vec4 c = texture(cloth, spot, -0.4);
  vec3 lit = c.rgb * light * (1.0 + shine * 0.55) + c.a * max(shine, 0.0) * 0.045;
  color = vec4(min(lit, vec3(c.a)), c.a) * alpha;
}`;

const NAMES = ["view", "size", "shift", "x", "depth", "turn", "swing", "trail", "ripple", "drape", "time", "phase", "pivot", "top", "stands", "light", "alpha", "shadow"] as const;

class Mesh implements Painter {
  working = true;
  private at = {} as Record<(typeof NAMES)[number], WebGLUniformLocation | null>;

  static create(onBack: () => void): Mesh | null {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: true, depth: false, stencil: false });
    if (!gl) return null;
    const mesh = new Mesh(canvas, gl);
    if (!mesh.build()) return null;
    // Phones take the graphics chip away from pages in the background.
    canvas.addEventListener("webglcontextlost", (event) => {
      event.preventDefault();
      mesh.working = false;
    });
    canvas.addEventListener("webglcontextrestored", () => {
      mesh.working = mesh.build();
      onBack();
    });
    return mesh;
  }

  private constructor(readonly canvas: HTMLCanvasElement, private readonly gl: WebGL2RenderingContext) {}

  private build(): boolean {
    const { gl } = this;
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, BEND], [gl.FRAGMENT_SHADER, COLOR]] as const) {
      const shader = gl.createShader(type);
      if (!shader) return false;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.bindAttribLocation(program, 0, "at");
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return false;
    gl.useProgram(program);
    for (const name of NAMES) this.at[name] = gl.getUniformLocation(program, name);
    const points: number[] = [];
    const corners: number[] = [];
    for (let row = 0; row <= DOWN; row++) {
      for (let column = 0; column <= ACROSS; column++) {
        points.push(column / ACROSS, row / DOWN);
        if (row === DOWN || column === ACROSS) continue;
        const n = row * (ACROSS + 1) + column;
        corners.push(n, n + 1, n + ACROSS + 1, n + 1, n + ACROSS + 2, n + ACROSS + 1);
      }
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(points), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(corners), gl.STATIC_DRAW);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    return true;
  }

  load(picture: HTMLCanvasElement): WebGLTexture {
    const { gl } = this;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, picture);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return texture;
  }

  drop = (texture: WebGLTexture) => this.gl.deleteTexture(texture);

  clear(frame: Frame, scale: number) {
    const { gl } = this;
    fit(this.canvas, frame, scale);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(this.at.view, frame.width, frame.height);
    gl.uniform2f(this.at.size, frame.w, frame.h);
    gl.uniform1f(this.at.time, frame.time % 1000);
    gl.uniform1f(this.at.top, frame.top);
  }

  draw(texture: WebGLTexture, { x, depth, turn, light, alpha, motion, piece }: Pose, frame: Frame) {
    const { gl, at } = this;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1f(at.x, x);
    gl.uniform1f(at.depth, depth);
    gl.uniform1f(at.turn, turn);
    gl.uniform1f(at.swing, motion.swing);
    gl.uniform1f(at.trail, motion.trail);
    gl.uniform1f(at.ripple, motion.ripple);
    gl.uniform1f(at.drape, Math.min(1, Math.abs(turn)) * piece.soft);
    gl.uniform1f(at.phase, (piece.id * 2.4) % 6.28);
    gl.uniform1f(at.pivot, piece.stands ? 1 : PICTURE.hook / PICTURE.height);
    gl.uniform1f(at.stands, piece.stands ? 1 : 0);
    gl.uniform1f(at.light, light);
    gl.uniform1f(at.alpha, alpha);
    // First its shadow on what hangs behind it, so dark clothes stay apart.
    gl.uniform1f(at.shadow, 0.34);
    gl.uniform2f(at.shift, 0, frame.h * 0.012);
    gl.drawElements(gl.TRIANGLES, ACROSS * DOWN * 6, gl.UNSIGNED_SHORT, 0);
    gl.uniform1f(at.shadow, 0);
    gl.uniform2f(at.shift, 0, 0);
    gl.drawElements(gl.TRIANGLES, ACROSS * DOWN * 6, gl.UNSIGNED_SHORT, 0);
  }

  end = () => this.gl.getExtension("WEBGL_lose_context")?.loseContext();
}

/** For the few devices without a graphics chip for the browser: the same rail, with clothes that swing but don't bend. */
class Flat implements Painter {
  readonly working = true;
  readonly canvas = document.createElement("canvas");
  private readonly pen = this.canvas.getContext("2d");
  private scale = 1;

  load = (picture: HTMLCanvasElement) => picture;
  drop = () => undefined;
  end = () => undefined;

  clear(frame: Frame, scale: number) {
    fit(this.canvas, frame, scale);
    this.scale = scale;
    this.pen?.setTransform(1, 0, 0, 1, 0, 0);
    this.pen?.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  draw(picture: HTMLCanvasElement, { x, turn, alpha, motion, piece }: Pose, { width, w, h, top }: Frame) {
    const { pen, scale } = this;
    if (!pen) return;
    const pivot = piece.stands ? h : (h * PICTURE.hook) / PICTURE.height;
    pen.globalAlpha = alpha;
    pen.setTransform(scale * Math.cos(turn), 0, piece.stands ? 0 : scale * Math.sin(motion.swing), scale, scale * (width / 2 + x), scale * (top + pivot));
    pen.drawImage(picture, -w / 2, -pivot, w, h);
  }
}

function fit(canvas: HTMLCanvasElement, { width, height }: Frame, scale: number) {
  const [across, down] = [Math.round(width * scale), Math.round(height * scale)];
  if (canvas.width === across && canvas.height === down) return;
  canvas.width = across;
  canvas.height = down;
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
}
