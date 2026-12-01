/**
 * Web-compatible mobile helpers adapted from phone-migration:
 * - Magic-byte MIME sniffing for Android camera captures with empty file.type
 * - Straight-line Haversine distance check
 * - Google Maps turn-by-turn directions launcher
 */

export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
export const FAR_FROM_ISSUE_METRES = 150;

export async function sniffPhotoMime(blob: Blob): Promise<"image/jpeg" | "image/png" | ""> {
  if (typeof blob.slice !== "function" || typeof blob.arrayBuffer !== "function") {
    return "";
  }
  try {
    const head = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
    if (head[0] === 0xff && head[1] === 0xd8) return "image/jpeg";
    if (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) {
      return "image/png";
    }
  } catch {
    return "";
  }
  return "";
}

/**
 * Ensures the photo has a valid image/jpeg or image/png MIME type (checking magic bytes
 * if the mobile browser leaves file.type empty). Returns null if invalid.
 */
export async function normalizePhotoFile(file: File): Promise<File | null> {
  if (file.type === "image/jpeg" || file.type === "image/png") {
    return file;
  }
  const sniffed = await sniffPhotoMime(file);
  if (!sniffed) {
    return null;
  }
  const defaultName = sniffed === "image/png" ? "photo.png" : "photo.jpg";
  return new File([file], file.name || defaultName, {
    type: sniffed,
    lastModified: file.lastModified || Date.now(),
  });
}

/** Straight-line distance in metres between two WGS84 points. */
export function distanceMetres(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLon = rad(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

/** Open turn-by-turn directions in Google Maps (mobile app on phones, web elsewhere). */
export function openDirections(latitude: number, longitude: number): void {
  const url = `https://www.google.com/maps/dir/?api=1&destination=${latitude},${longitude}`;
  window.open(url, "_blank", "noopener,noreferrer");
}
