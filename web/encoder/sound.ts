/** The sound of a video, in AAC, by time. Copied where it can be, otherwise encoded once from beginning to end beside the picture. */
import { registerAacEncoder } from "@mediabunny/aac-encoder";
import { AdtsOutputFormat, AudioSampleSink, AudioSampleSource, EncodedPacket, EncodedPacketSink, NullTarget, Output, canEncodeAudio } from "mediabunny";
import { AUDIO_KBPS } from "./rules";
import type { Film } from "./source";
import { Stop } from "./talk";

export interface Sound { meta: EncodedAudioChunkMetadata; packets: EncodedPacket[] }
export interface SoundTrack { /** Everything that begins from `from` until before `to`. */ part: (from: number, to: number, first: boolean, last: boolean) => Promise<Sound | null>; end: () => void }
const moved = (packet: EncodedPacket, origin: number) => packet.clone({ timestamp: packet.timestamp - origin / 1e6 });
/** Encoders begin with a little silence that lies before the start. */
const LEAD_US = 100_000;

const copied = async (film: Film): Promise<SoundTrack> => {
  const sink = new EncodedPacketSink(film.audio!);
  const decoderConfig = (await film.audio!.getDecoderConfig())!;
  return {
    end: () => {},
    part: async (from, to, first, last) => {
      const packets: EncodedPacket[] = [];
      const start = first ? -LEAD_US : from;
      let packet = (await sink.getPacket((start + film.origin) / 1e6)) ?? (await sink.getFirstPacket());
      for (; packet; packet = await sink.getNextPacket(packet)) {
        const at = packet.microsecondTimestamp - film.origin;
        if (at >= to && !last) break;
        if (at > to) break;
        if (at >= start) packets.push(moved(packet, film.origin));
      }
      return packets.length ? { meta: { decoderConfig }, packets } : null;
    },
  };
};
const encoded = async (film: Film, kbps: number): Promise<SoundTrack> => {
  const track = film.audio!;
  if (!(await track.canDecode())) throw new Stop("noSound");
  const [channels, rate] = await Promise.all([track.getNumberOfChannels(), track.getSampleRate()]);
  const [numberOfChannels, sampleRate, bitrate] = [Math.min(2, channels), [32_000, 44_100, 48_000].includes(rate) ? rate : 48_000, kbps * 1000];
  if (!(await canEncodeAudio("aac", { numberOfChannels, sampleRate, bitrate }))) registerAacEncoder();
  const ready: EncodedPacket[] = [];
  let meta: EncodedAudioChunkMetadata | undefined, reached = -Infinity, over = false, ended = false, failure: unknown;
  let tell: (() => void)[] = [];
  const news = () => { const now = tell; tell = []; for (const go of now) go(); };
  void (async () => {
    const output = new Output({ format: new AdtsOutputFormat(), target: new NullTarget() });
    const source = new AudioSampleSource({ codec: "aac", bitrate, transform: { numberOfChannels, sampleRate }, onEncodedPacket: (packet, about) => { meta ??= about?.decoderConfig ? about : undefined; ready.push(moved(packet, film.origin)); reached = packet.microsecondTimestamp - film.origin; news(); } });
    output.addAudioTrack(source);
    await output.start();
    for await (const sample of new AudioSampleSink(track).samples()) { try { if (ended) break; await source.add(sample); } finally { sample.close(); } }
    if (ended) await output.cancel(); else { source.close(); await output.finalize(); }
  })().catch((error) => { failure = error; }).finally(() => { over = true; news(); });
  return {
    end: () => { ended = true; },
    part: async (from, to, first, last) => {
      while (!over && (last || reached < to)) await new Promise<void>((go) => tell.push(go));
      if (failure) throw failure;
      const at = (time: number) => { let [low, high] = [0, ready.length]; while (low < high) { const middle = (low + high) >> 1; if (ready[middle]!.microsecondTimestamp < time) low = middle + 1; else high = middle; } return low; };
      const packets = ready.slice(at(first ? -LEAD_US : from), last ? undefined : at(to));
      return packets.length && meta ? { meta, packets } : null;
    },
  };
};
/** Small versions get small sound: a phone on a slow line should not load a studio's. */
export const soundFor = (film: Film) => {
  const made = new Map<string, Promise<SoundTrack>>();
  const once = (name: string, make: () => Promise<SoundTrack>) => { if (!made.has(name)) { const track = make(); track.catch(() => {}); made.set(name, track); } return made.get(name)!; };
  return {
    of: (label: string): Promise<SoundTrack> | null => {
      if (!film.audio) return null;
      const small = label === "480p" || label === "720p";
      if (film.audioCopy && (!small || film.audioKbps <= AUDIO_KBPS * 1.5)) return once("copy", () => copied(film));
      return film.audioCopy ? once("small", () => encoded(film, AUDIO_KBPS)) : once("all", () => encoded(film, 128));
    },
    end: () => { for (const track of made.values()) void track.then((t) => t.end(), () => {}); },
  };
};
