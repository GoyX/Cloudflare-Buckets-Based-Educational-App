/**
 * Turns a stretch of the video into finished pieces, for all versions at once: decoded one time, then encoded several times.
 * The browser's own decoder and encoder do the work, on the graphics card where there is one. Pictures go straight from one
 * to the other; the encoder makes them smaller itself. Drawing them on a canvas first took five times as long and looked worse.
 */
import { BufferTarget, EncodedAudioPacketSource, EncodedPacket, EncodedPacketSink, EncodedVideoPacketSource, MpegTsOutputFormat, Output } from "mediabunny";
import type { Rendition } from "./rules";
import type { Sound } from "./sound";
import type { Film } from "./source";
import { Stop } from "./talk";

/** `gpu`: the graphics card, or nothing. `cpu`: the browser's own program. `drawn`: the same, with every picture drawn first, for files nothing else copes with. */
export type Way = "gpu" | "cpu" | "drawn";
/** A driver that hangs says nothing at all. This long without any progress counts as a failure. */
const HANG_MS = 30_000;
/** Key frames this often, so that jumping inside a piece is quick. */
const KEY_US = 2_000_000;

const within = async <T>(work: Promise<T>, control: AbortSignal, ms = HANG_MS): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined, off = () => {};
  try { return await Promise.race([work, new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error("the codec does not answer")), ms); const quit = () => no(control.reason); if (control.aborted) quit(); else { control.addEventListener("abort", quit, { once: true }); off = () => control.removeEventListener("abort", quit); } })]); } finally { clearTimeout(timer); off(); }
};

/** The smallest "level" of H.264 that allows this size and speed. Players use it to know whether they can cope. */
const levelOf = (width: number, height: number, fps: number, kbps: number) => {
  const blocks = Math.ceil(width / 16) * Math.ceil(height / 16);
  const [level] = ([[0x1e, 1620, 40_500, 12_500], [0x1f, 3600, 108_000, 17_500], [0x20, 5120, 216_000, 25_000], [0x28, 8192, 245_760, 25_000], [0x2a, 8704, 522_240, 62_500], [0x32, 22_080, 589_824, 168_750], [0x33, 36_864, 983_040, 300_000]] as const).find(([, size, speed, rate]) => blocks <= size && blocks * fps <= speed && kbps <= rate) ?? [0x34];
  return level.toString(16).padStart(2, "0");
};
export const encoderFor = async (r: Rendition, fps: number, way: Way): Promise<VideoEncoderConfig | null> => {
  const level = levelOf(r.width, r.height, fps, r.kbps);
  for (const hardwareAcceleration of (way === "gpu" ? ["prefer-hardware"] : ["prefer-software", "no-preference"]) as HardwareAcceleration[]) {
    for (const profile of ["6400", "4d00", "42e0"]) {
      const config: VideoEncoderConfig = { codec: `avc1.${profile}${level}`, width: r.width, height: r.height, bitrate: r.kbps * 1000, bitrateMode: "variable", framerate: Math.round(fps * 100) / 100, latencyMode: "quality", hardwareAcceleration, avc: { format: "avc" } };
      if ((await VideoEncoder.isConfigSupported(config).catch(() => null))?.supported) return config;
    }
  }
  return null;
};
export const decoderFor = async (film: Film, way: Way): Promise<VideoDecoderConfig | null> => {
  for (const hardwareAcceleration of (way === "gpu" ? ["prefer-hardware", "no-preference"] : ["prefer-software", "no-preference"]) as HardwareAcceleration[]) {
    const config = { ...film.decoder, hardwareAcceleration };
    if ((await VideoDecoder.isConfigSupported(config).catch(() => null))?.supported) return config;
  }
  return null;
};

/** Puts picture and sound into one piece that can be played by itself. */
export const pack = async (video: { meta: EncodedVideoChunkMetadata; packets: EncodedPacket[] }, sound: Sound | null): Promise<ArrayBuffer> => {
  const target = new BufferTarget();
  // Ten seconds are added to every time, the same in all pieces, because a time below zero upsets some players.
  const output = new Output({ format: new MpegTsOutputFormat({ timestampOffset: 10 }), target });
  const picture = new EncodedVideoPacketSource("avc");
  output.addVideoTrack(picture);
  const audio = sound && new EncodedAudioPacketSource("aac");
  if (audio) output.addAudioTrack(audio);
  await output.start();
  await Promise.all([
    (async () => { for (const [i, packet] of video.packets.entries()) await picture.add(packet, i ? undefined : video.meta); picture.close(); })(),
    (async () => { if (audio) { for (const [i, packet] of sound.packets.entries()) await audio.add(packet, i ? undefined : sound.meta); audio.close(); } })(),
  ]);
  await output.finalize();
  return target.buffer!;
};
/** The pictures of one piece as they are in the file. */
export const copyPiece = async (film: Film, n: number) => {
  const sink = new EncodedPacketSink(film.video);
  const packets: EncodedPacket[] = [];
  const until = film.cuts[n + 1]!;
  const last = n === film.cuts.length - 2;
  let packet = await sink.getKeyPacket((film.cuts[n]! + film.origin + 1) / 1e6, { verifyKeyPackets: false });
  for (; packet; packet = await sink.getNextPacket(packet)) {
    if (!last && packet.type === "key" && packet.microsecondTimestamp - film.origin >= until) break;
    packets.push(packet.clone({ timestamp: packet.timestamp - film.origin / 1e6 }));
  }
  if (!packets.length) throw new Error("an empty piece");
  return { meta: { decoderConfig: film.decoder }, packets };
};

const SMALL = [32, 18] as const;
const glance = (picture: CanvasImageSource) => {
  const canvas = new OffscreenCanvas(...SMALL);
  const pen = canvas.getContext("2d", { alpha: false, willReadFrequently: true })!;
  pen.drawImage(picture, 0, 0, ...SMALL);
  return pen.getImageData(0, 0, ...SMALL).data;
};
/** Does the first encoded picture show what went in? A faulty driver can answer "fine" and deliver green, black or shifted pictures. */
const looksRight = async (before: Uint8ClampedArray, packet: EncodedPacket, config: VideoDecoderConfig, control: AbortSignal) => {
  let after: Uint8ClampedArray | null = null, failure: unknown;
  const decoder = new VideoDecoder({ output: (frame) => { after ??= glance(frame); frame.close(); }, error: (error) => { failure = error; } });
  try {
    decoder.configure({ ...config, hardwareAcceleration: "no-preference" });
    decoder.decode(packet.toEncodedVideoChunk());
    await within(decoder.flush(), control);
  } catch (error) { failure ??= error; } finally { if (decoder.state !== "closed") decoder.close(); }
  control.throwIfAborted();
  if (failure || !after) return false;
  let apart = 0;
  for (let i = 0; i < before.length; i++) apart += Math.abs(before[i]! - after[i]!);
  return (apart / before.length) * (4 / 3) < 30;
};

export interface Lens { way: Way; run: (from: number, to: number, wanted: (label: string, n: number) => boolean, done: (label: string, n: number, video: { meta: EncodedVideoChunkMetadata; packets: EncodedPacket[] }) => void, control: AbortSignal, moving: () => void) => Promise<void>; close: () => void }
/** A decoder with its encoders. They are kept from one stretch to the next, because starting them takes longer than using them. */
export const openLens = async (film: Film, renditions: Rendition[], way: Way, alwaysDraw = false): Promise<Lens | null> => {
  const decoding = await decoderFor(film, way);
  if (!decoding) throw new Stop("noDecoder");
  const configs = await Promise.all(renditions.map((r) => encoderFor(r, film.fps, way)));
  if (configs.some((config) => !config)) return null;
  const draw = film.draw || alwaysDraw || way === "drawn";
  let failure: unknown = null;
  const fail = (error: unknown) => { failure ??= error; };
  interface Line { r: Rendition; encoder: VideoEncoder; meta?: EncodedVideoChunkMetadata; packets: EncodedPacket[]; n: number; lastKey: number; lastN: number; before: Uint8ClampedArray | null; checked: boolean; got: (n: number, packets: EncodedPacket[]) => void; pen?: OffscreenCanvasRenderingContext2D }
  const pieceAt = (us: number) => { let [low, high] = [0, film.cuts.length - 2]; while (low < high) { const middle = (low + high + 1) >> 1; if (film.cuts[middle]! <= us) low = middle; else high = middle - 1; } return low; };
  let moved = () => {};
  const lines = renditions.map((r, i): Line => {
    const line: Line = { r, packets: [], n: -1, lastKey: -Infinity, lastN: -1, before: null, checked: false, got: () => {}, encoder: null as never };
    line.encoder = new VideoEncoder({
      output: (chunk, meta) => {
        moved();
        if (meta?.decoderConfig) line.meta = { decoderConfig: meta.decoderConfig };
        const packet = EncodedPacket.fromEncodedChunk(chunk);
        const n = pieceAt(chunk.timestamp);
        if (n > line.n) { if (line.packets.length) line.got(line.n, line.packets); line.packets = []; line.n = n; }
        line.packets.push(packet);
      },
      error: fail,
    });
    line.encoder.configure(configs[i]!);
    if (draw) { const pen = new OffscreenCanvas(r.width, r.height).getContext("2d", { alpha: false })!; pen.imageSmoothingQuality = "high"; line.pen = pen; }
    return line;
  });
  const close = () => { for (const { encoder } of lines) if (encoder.state !== "closed") encoder.close(); };
  /** The picture upright and in the version's own size. */
  const drawn = (line: Line, frame: VideoFrame) => {
    const pen = line.pen!;
    const { width, height } = line.r;
    const across = film.rotation % 180 !== 0;
    pen.setTransform(1, 0, 0, 1, width / 2, height / 2);
    pen.rotate((film.rotation * Math.PI) / 180);
    const [w, h] = across ? [height, width] : [width, height];
    pen.drawImage(frame, -w / 2, -h / 2, w, h);
    return new VideoFrame(pen.canvas, { timestamp: frame.timestamp, duration: frame.duration ?? undefined });
  };
  const run: Lens["run"] = async (from, to, wanted, done, control, moving) => {
    moved = moving;
    const [start, end] = [film.cuts[from]!, to === film.cuts.length - 1 ? Infinity : film.cuts[to]!];
    const checks: Promise<void>[] = [];
    for (const line of lines) {
      Object.assign(line, { packets: [], n: -1, lastKey: -Infinity, lastN: -1 });
      line.got = (n, packets) => {
        if (!line.meta) return fail(new Error("no description of the video"));
        const video = { meta: line.meta, packets };
        const { before } = line;
        if (line.checked || !before) return done(line.r.label, n, video);
        line.before = null;
        line.checked = true;
        checks.push(looksRight(before, packets[0]!, line.meta.decoderConfig!, control).then((right) => { if (right) done(line.r.label, n, video); else { line.checked = false; fail(new Error("the encoded picture is wrong")); } }, fail));
      };
    }
    const encode = (frame: VideoFrame) => {
      const at = frame.timestamp;
      const n = pieceAt(at);
      for (const line of lines) {
        if (!wanted(line.r.label, n)) continue;
        const picture = draw ? drawn(line, frame) : frame;
        try {
          const keyFrame = n !== line.lastN || at - line.lastKey >= KEY_US - 1000;
          if (keyFrame) { line.lastKey = at; line.lastN = n; }
          if (!line.checked && !line.before) line.before = glance(picture);
          line.encoder.encode(picture, { keyFrame });
        } finally { if (picture !== frame) picture.close(); }
      }
    };
    // Recordings of a screen store no new picture while nothing moves. A piece that would begin without one gets the last one again.
    let last: VideoFrame | null = null;
    let next = from;
    const fillUntil = (at: number) => {
      for (; next < to && film.cuts[next]! < at; next++) {
        if (!last) continue;
        const again = new VideoFrame(last, { timestamp: film.cuts[next]! });
        try { encode(again); } finally { again.close(); }
      }
    };
    const decoder = new VideoDecoder({
      output: (frame) => {
        try {
          moved();
          const at = frame.timestamp;
          if (failure || at >= end) return;
          if (at >= start) {
            // A few milliseconds late is only rounding.
            if (next < to && Math.abs(at - film.cuts[next]!) < 1000) next++;
            fillUntil(at);
            encode(frame);
          }
          last?.close();
          last = frame.clone();
        } catch (error) { fail(error); } finally { frame.close(); }
      },
      error: fail,
    });
    const ready = (codec: VideoDecoder | VideoEncoder, size: () => number, few: number) => within(new Promise<void>((go) => { const look = () => { if (size() <= few || failure || codec.state === "closed") { codec.removeEventListener("dequeue", look); go(); } }; codec.addEventListener("dequeue", look); look(); }), control);
    try {
      if (failure) throw failure;
      decoder.configure(decoding);
      const sink = new EncodedPacketSink(film.video);
      let packet = (await sink.getKeyPacket((start + film.origin + 1) / 1e6, { verifyKeyPackets: false })) ?? (await sink.getFirstKeyPacket({ verifyKeyPackets: false }));
      let beyond = false, after = 0;
      for (; packet && !failure; packet = await sink.getNextPacket(packet)) {
        control.throwIfAborted();
        const at = packet.microsecondTimestamp - film.origin;
        // Pictures shown before a key frame may be stored after it, so reading goes on until one that comes later.
        if (at >= end && ((beyond && packet.type !== "key") || ++after > 24)) break;
        if (packet.type === "key" && at >= end) { if (beyond) break; beyond = true; }
        if (decoder.decodeQueueSize > 8) await ready(decoder, () => decoder.decodeQueueSize, 4);
        for (const { encoder } of lines) if (encoder.encodeQueueSize > 12) await ready(encoder, () => encoder.encodeQueueSize, 6);
        if (failure) break;
        decoder.decode(new EncodedVideoChunk({ type: packet.type, timestamp: at, duration: packet.microsecondDuration, data: packet.data }));
      }
      if (!failure) await within(decoder.flush(), control);
      if (!failure) fillUntil(Infinity);
      if (!failure) for (const { encoder } of lines) await within(encoder.flush(), control);
      if (failure) throw failure;
      for (const line of lines) { if (line.packets.length) line.got(line.n, line.packets); line.packets = []; }
      await Promise.all(checks);
      if (failure) throw failure;
    } catch (error) { control.throwIfAborted(); throw failure ?? error; } finally { (last as VideoFrame | null)?.close(); if (decoder.state !== "closed") decoder.close(); }
  };
  return { way, run, close };
};
