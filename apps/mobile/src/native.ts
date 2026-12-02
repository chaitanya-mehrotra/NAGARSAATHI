/**
 * Camera, gallery, GPS and maps. On a phone these use the native Capacitor plugins; in a
 * desktop browser the same calls fall back to a file picker and the browser's location.
 */

import { Capacitor } from "@capacitor/core";
import { Camera, CameraResultType, CameraSource } from "@capacitor/camera";
import { Geolocation } from "@capacitor/geolocation";

export const isNative = () => Capacitor.isNativePlatform();

export class PhotoTypeError extends Error {
  constructor() {
    super("Use a JPEG or PNG photo");
    this.name = "PhotoTypeError";
  }
}

const MAX_BYTES = 10 * 1024 * 1024;

async function sniffType(blob: Blob): Promise<string> {
  const head = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
  if (head[0] === 0xff && head[1] === 0xd8) return "image/jpeg";
  if (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47)
    return "image/png";
  return "";
}

/** The API accepts JPEG or PNG under 10 MB; label the blob with its real type. */
export async function normalizePhoto(blob: Blob): Promise<Blob> {
  const type = (await sniffType(blob)) || blob.type;
  if (type !== "image/jpeg" && type !== "image/png") throw new PhotoTypeError();
  if (blob.size > MAX_BYTES) throw new Error("Photo is larger than 10 MB");
  return blob.type === type ? blob : new Blob([blob], { type });
}

function pickFile(capture: boolean): Promise<Blob | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/jpeg,image/png";
    if (capture) input.setAttribute("capture", "environment");
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

/**
 * Take a photo with the camera. On a phone this opens the camera app; elsewhere it opens a
 * file picker. Returns null when the person cancels.
 */
export async function takePhoto(): Promise<Blob | null> {
  if (!isNative()) {
    const file = await pickFile(true);
    return file ? normalizePhoto(file) : null;
  }
  try {
    const photo = await Camera.getPhoto({
      source: CameraSource.Camera,
      resultType: CameraResultType.Uri,
      quality: 85,
      width: 1920,
      correctOrientation: true,
      saveToGallery: false,
    });
    if (!photo.webPath) return null;
    const blob = await (await fetch(photo.webPath)).blob();
    return normalizePhoto(blob);
  } catch (error) {
    if (/cancel/i.test(String((error as Error)?.message))) return null;
    throw error;
  }
}

/**
 * Choose an existing photo. A file input passes the original bytes through untouched, so the
 * server's Content Credentials check still sees them.
 */
export async function choosePhoto(): Promise<Blob | null> {
  const file = await pickFile(false);
  return file ? normalizePhoto(file) : null;
}

export interface Position {
  latitude: number;
  longitude: number;
  accuracy: number;
}

export async function currentPosition(): Promise<Position> {
  if (isNative()) {
    const status = await Geolocation.checkPermissions();
    if (status.location !== "granted") {
      const asked = await Geolocation.requestPermissions({ permissions: ["location"] });
      if (asked.location !== "granted") throw new Error("Location permission denied");
    }
  }
  const { coords } = await Geolocation.getCurrentPosition({
    enableHighAccuracy: true,
    timeout: 15000,
    maximumAge: 30000,
  });
  return { latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy };
}

/** Straight-line distance in metres between two points. */
export function distanceMetres(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLon = rad(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

/** Open turn-by-turn directions in Google Maps (the app on a phone, the website elsewhere). */
export function openDirections(latitude: number, longitude: number) {
  const url = `https://www.google.com/maps/dir/?api=1&destination=${latitude},${longitude}`;
  window.open(url, "_blank", "noopener");
}
