import { config } from '../config';

export interface LocalMedia {
  id: string;
  type: string;
  dataUrl: string;
}

/** The server said no; trying again will not help. */
export class Rejected extends Error {}

export const mediaUrl = (id: string, token: string): string => `${config.apiUrl}/api/incidents/media/${id}?token=${encodeURIComponent(token)}`;

export async function uploadMedia(token: string, media: LocalMedia): Promise<void> {
  const blob = await (await fetch(media.dataUrl)).blob();
  const res = await fetch(`${config.apiUrl}/api/incidents/media`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'x-media-id': media.id, 'content-type': media.type },
    body: blob,
    signal: AbortSignal.timeout(30_000),
  });
  if (res.ok) return;
  if (res.status >= 400 && res.status < 500) throw new Rejected(res.status === 413 ? 'Attachment is too large' : 'Attachment was refused');
  throw new Error(`upload failed (${res.status})`);
}

export const blobToDataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

function draw(source: CanvasImageSource, width: number, height: number): string {
  const scale = Math.min(1, 1280 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  canvas.getContext('2d')!.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.7);
}

/** Small enough to get through a weak connection. */
export async function shrinkPhoto(file: Blob): Promise<string> {
  const bitmap = await createImageBitmap(file);
  return draw(bitmap, bitmap.width, bitmap.height);
}

/** The frame on screen right now, or null if there is none. */
export const captureFrame = (video: HTMLVideoElement): string | null => (video.videoWidth > 2 ? draw(video, video.videoWidth, video.videoHeight) : null);
