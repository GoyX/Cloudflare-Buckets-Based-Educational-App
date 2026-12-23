/** Pictures made ready in the browser, and files sent straight to the storage. */
export const putFile = (to: { url: string; headers: Record<string, string> }, body: Blob, progress?: (share: number) => void) => new Promise<void>((resolve, reject) => {
  const request = new XMLHttpRequest(); // fetch() cannot report how much has been sent
  request.open("PUT", to.url);
  for (const [name, value] of Object.entries(to.headers)) request.setRequestHeader(name, value);
  request.upload.onprogress = (e) => { if (e.lengthComputable) progress?.(e.loaded / e.total); };
  request.onload = () => (request.status >= 200 && request.status < 300 ? resolve() : reject(new Error(String(request.status))));
  request.onerror = request.onabort = () => reject(new Error("cut"));
  request.send(body);
});
type Drawable = HTMLImageElement | HTMLVideoElement | ImageBitmap;
/** At most `max` wide, and cut to `ratio` around the middle when one is given. WebP, or JPEG where the browser cannot write WebP (Safari). */
export const picture = async (from: Drawable, width: number, height: number, max: number, ratio?: number): Promise<Blob> => {
  const wide = ratio ? Math.min(width, height * ratio) : width;
  const high = ratio ? wide / ratio : height;
  const scale = Math.min(1, max / wide);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(wide * scale));
  canvas.height = Math.max(1, Math.round(high * scale));
  canvas.getContext("2d")!.drawImage(from, (width - wide) / 2, (height - high) / 2, wide, high, 0, 0, canvas.width, canvas.height);
  const make = (type: string) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.82));
  const webp = await make("image/webp");
  const done = webp?.type === "image/webp" ? webp : await make("image/jpeg");
  if (!done) throw new Error("no picture");
  return done;
};
export const openImage = (file: Blob) => new Promise<HTMLImageElement>((resolve, reject) => {
  const image = new Image();
  const url = URL.createObjectURL(file);
  image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
  image.onerror = () => { URL.revokeObjectURL(url); reject(new Error("not a picture")); };
  image.src = url;
});
/** The first moment of a film that shows something. */
export const openFilm = (file: Blob) => new Promise<HTMLVideoElement>((resolve, reject) => {
  const film = document.createElement("video");
  film.muted = true;
  film.playsInline = true;
  film.preload = "auto";
  film.onloadeddata = () => { film.onseeked = () => resolve(film); film.currentTime = Math.min(0.1, film.duration / 2 || 0); };
  film.onerror = () => reject(new Error("not a film"));
  film.src = URL.createObjectURL(file);
});
