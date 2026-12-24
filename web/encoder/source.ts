/** Reads a video file: what is in it, whether it can be stored as it is, and where it is cut. The file is read in small parts and never held whole. */
import { ALL_FORMATS, BlobSource, EncodedPacketSink, Input, type InputAudioTrack, type InputVideoTrack } from "mediabunny";
import type { Source } from "./rules";
import { Stop } from "./talk";

const MB = 1024 * 1024;
/** The student's player asks for about six seconds at a time. */
const PIECE_US = 6_000_000;
/** With key frames further apart than this a copy would make pieces too long to jump into, so the video is encoded instead. */
const LONGEST_US = 12_000_000;
/** Recognises a file, wherever it lies and whatever it is called now: its size, and its first and last megabyte. */
export const fingerprint = async (file: File) => {
  const parts = await Promise.all([file.slice(0, MB), file.slice(Math.max(MB, file.size - MB))].map((part) => part.arrayBuffer())).catch((cause) => { throw new Stop("fileGone", true, { cause }); });
  const whole = new Uint8Array(await new Blob([`${file.size}|`, ...parts]).arrayBuffer());
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", whole)));
};
export const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

export interface Film extends Source {
  input: Input; video: InputVideoTrack; audio: InputAudioTrack | null;
  decoder: VideoDecoderConfig; rotation: number;
  /** The picture has to be drawn before it can be encoded: turned upright, or made 8-bit. */
  draw: boolean;
  fps: number;
  /** Everything is counted from the first picture, in millionths of a second. */
  origin: number;
  /** Where the pieces begin, and the end. */
  cuts: number[];
  audioKbps: number; audioCopy: boolean;
}
/** 8-bit pictures with the usual colours: everything a phone can play. */
const PLAIN_AVC = /^avc[13]\.(42|4d|58|64)/i;
export const readFilm = async (file: File, mayCopy: (source: Source) => boolean): Promise<Film> => {
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) });
  try {
    const video = await input.getPrimaryVideoTrack().catch(() => null);
    if (!video) { await reachable(file); throw new Stop("notVideo"); }
    const audio = await input.getPrimaryAudioTrack();
    const config = await video.getDecoderConfig();
    if (!config) throw new Stop("noDecoder");
    const [width, height, rotation, hdr] = await Promise.all([video.getDisplayWidth(), video.getDisplayHeight(), video.getRotation(), video.hasHighDynamicRange()]);
    const sink = new EncodedPacketSink(video);
    const first = await sink.getFirstKeyPacket({ verifyKeyPackets: false });
    if (!first) throw new Stop("notVideo");
    const origin = first.microsecondTimestamp;

    const keys = [0];
    for (let key: typeof first | null = first; (key = await sink.getNextKeyPacket(key, { metadataOnly: true })); ) if (key.microsecondTimestamp - origin > keys.at(-1)!) keys.push(key.microsecondTimestamp - origin);
    let pictures = 0, bytes = 0, from = Infinity, to = 0;
    for await (const packet of sink.packets(first, undefined, { metadataOnly: true })) { pictures++; bytes += packet.byteLength; from = Math.min(from, packet.timestamp); to = Math.max(to, packet.timestamp + packet.duration); if (pictures >= 600) break; }
    const seconds = Math.max(0.04, to - from);
    const end = Math.max(1000, Math.round((await video.computeDuration()) * 1e6) - origin);

    const codec = await video.getCodec();
    const plain = PLAIN_AVC.test(config.codec);
    // Cut at key frames, so that nothing has to be decoded twice and all versions change at the same moment.
    const cuts = [0];
    for (const [i, key] of keys.entries()) if (i && (key - cuts.at(-1)! >= PIECE_US - 100_000 || (keys[i + 1] ?? end) - cuts.at(-1)! > LONGEST_US)) cuts.push(key);
    const longest = Math.max(...cuts.map((cut, i) => (cuts[i + 1] ?? end) - cut));
    const kbps = Math.round((bytes * 8) / seconds / 1000);
    const source: Source = { width, height, kbps, copy: codec === "avc" && plain && rotation === 0 && !hdr && longest <= LONGEST_US };
    const evenly = longest > LONGEST_US;
    if (evenly || !mayCopy(source)) { source.copy = false; if (evenly) { cuts.length = 0; for (let at = 0; at < end - 500_000 || !at; at += PIECE_US) cuts.push(at); } }
    cuts.push(end);

    let audioKbps = 0, audioCopy = false;
    if (audio) {
      let sound = 0, length = 0;
      for await (const packet of new EncodedPacketSink(audio).packets(undefined, undefined, { metadataOnly: true })) { sound += packet.byteLength; length += packet.duration; if (length > 20) break; }
      audioKbps = length ? Math.round((sound * 8) / length / 1000) : 0;
      audioCopy = (await audio.getCodec()) === "aac" && (await audio.getNumberOfChannels()) <= 2;
      if (!audioCopy && !(await audio.canDecode())) throw new Stop("noSound");
      // Sound that goes on after the last picture belongs to the last piece.
      cuts[cuts.length - 1] = Math.max(end, Math.min(end + LONGEST_US, Math.round((await audio.computeDuration()) * 1e6) - origin));
    }
    const { rotation: _, flip: __, ...decoder } = config as VideoDecoderConfig & { rotation?: number; flip?: boolean };
    return { ...source, input, video, audio, decoder, rotation, draw: rotation !== 0 || hdr || !eightBit(config.codec), fps: Math.min(120, Math.max(1, pictures / seconds)), origin, cuts, audioKbps, audioCopy };
  } catch (error) { input.dispose(); throw await fileTrouble(error, file); }
};
/** Codecs name their depth of colour in their own ways. When in doubt the picture is drawn, which is always right and only slower. */
const eightBit = (codec: string) => PLAIN_AVC.test(codec) || /^(hvc1|hev1)\.1\./.test(codec) || codec === "vp8" || /^vp09\.00\.\d\d\.08/.test(codec) || /^av01\.0\.\d\d[MH]\.08/.test(codec);
const reachable = async (file: File) => { try { await file.slice(0, 1).arrayBuffer(); } catch (cause) { throw new Stop("fileGone", true, { cause }); } };
/** Moved, changed or deleted while it was read? Browsers say so in different ways, so the file itself is asked. */
export const fileTrouble = async (error: unknown, file: File) => { if (error instanceof Stop) return error; try { await reachable(file); return error; } catch (gone) { return gone; } };
