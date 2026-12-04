"use client";

export type PhotoSlotKey = "front" | "left" | "right";

export type ResizedPhoto = {
  slot: PhotoSlotKey;
  /** 미리보기용 data:image/... URL */
  dataUrl: string;
  /** POST /api/face-scans multipart/form-data 전송용 파일 Blob (장당 5MB 제한 충족) */
  blob: Blob;
  uploadFileName: string;
  width: number;
  height: number;
  shortEdge: number;
  /** 권장 짧은 변(720px) 미만일 때 사전 안내용 */
  lowResolution: boolean;
  fileName: string;
};

export const PHOTO_SLOTS: { key: PhotoSlotKey; label: string; guide: string; required?: boolean }[] = [
  { key: "front", label: "정면", guide: "정면을 바라보고 얼굴 전체가 나오게 찍어 주세요.", required: true },
  { key: "left", label: "좌측 30°", guide: "고개를 오른쪽으로 살짝 돌려 왼쪽 볼·턱선이 보이게 찍어 주세요." },
  { key: "right", label: "우측 30°", guide: "고개를 왼쪽으로 살짝 돌려 오른쪽 볼·턱선이 보이게 찍어 주세요." },
];

const MIN_SHORT_EDGE = 720;
const MAX_SHORT_EDGE = 1280;
const MAX_BYTES = 5 * 1024 * 1024; // 백엔드 장당 5MB 제한
const JPEG_QUALITY = 0.9; // 권장 품질 85~92 사이

/**
 * 명세서 2.1 권장 입력 규격 및 백엔드 POST /api/face-scans (장당 5MB 이하 JPG/PNG/WEBP)에 맞춰
 * 클라이언트에서 리사이즈 후 미리보기 Data URL과 전송용 Blob을 함께 생성한다.
 */
export async function resizePhotoForModelA(file: File, slot: PhotoSlotKey): Promise<ResizedPhoto> {
  const bitmap = await loadOrientedImage(file);
  const srcW = bitmap.width;
  const srcH = bitmap.height;
  const srcShort = Math.min(srcW, srcH);

  let scale = 1;
  if (srcShort > MAX_SHORT_EDGE) {
    scale = MAX_SHORT_EDGE / srcShort;
  }

  const targetW = Math.max(1, Math.round(srcW * scale));
  const targetH = Math.max(1, Math.round(srcH * scale));
  const shortEdge = Math.min(targetW, targetH);

  const canvas = document.createElement("canvas");
  canvas.width = targetW;
  canvas.height = targetH;

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    bitmap.close?.();
    throw new Error("사진을 처리할 수 없어요. 다른 브라우저에서 다시 시도해 주세요.");
  }

  ctx.drawImage(bitmap.source, 0, 0, targetW, targetH);
  bitmap.close?.();

  const usePng = file.type === "image/png" && scale === 1 && file.size < 1_500_000;
  const mimeType = usePng ? "image/png" : "image/jpeg";
  let blob = await canvasToBlob(canvas, mimeType, JPEG_QUALITY);

  // 만약 5MB를 초과하면 품질을 낮춰 JPEG로 재압축
  if (blob.size > MAX_BYTES) {
    blob = await canvasToBlob(canvas, "image/jpeg", 0.82);
  }
  if (blob.size > MAX_BYTES) {
    throw new Error("사진 용량이 5MB를 초과해요. 다른 사진으로 다시 시도해 주세요.");
  }

  const dataUrl = await blobToDataUrl(blob);
  const ext = blob.type === "image/png" ? "png" : "jpg";

  return {
    slot,
    dataUrl,
    blob,
    uploadFileName: `${slot}.${ext}`,
    width: targetW,
    height: targetH,
    shortEdge,
    lowResolution: srcShort < MIN_SHORT_EDGE,
    fileName: file.name,
  };
}

/**
 * 명세서 2.1 순서 규칙:
 * - 정면 1장 또는 정면 + 좌 30° + 우 30° 총 3장
 * - photos[0] = 정면, [1] = 좌측, [2] = 우측
 */
export function buildOrderedPhotos(
  photos: Partial<Record<PhotoSlotKey, ResizedPhoto>>,
): ResizedPhoto[] {
  if (!photos.front) return [];
  if (photos.left && photos.right) {
    return [photos.front, photos.left, photos.right];
  }
  return [photos.front];
}

export function buildOrderedImagesBase64(
  photos: Partial<Record<PhotoSlotKey, ResizedPhoto>>,
): string[] {
  return buildOrderedPhotos(photos).map((p) => p.dataUrl);
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("이미지 변환에 실패했어요."))),
      type,
      quality,
    );
  });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("미리보기를 생성하지 못했어요."));
    reader.readAsDataURL(blob);
  });
}

type LoadedSource = {
  source: CanvasImageSource;
  width: number;
  height: number;
  close?: () => void;
};

async function loadOrientedImage(file: File): Promise<LoadedSource> {
  if (typeof createImageBitmap === "function") {
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
      return { source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() };
    } catch {
      // 구형 WebView 등에서 옵션 미지원 시 HTMLImageElement로 폴백
    }
  }

  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new window.Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve({ source: img, width: img.naturalWidth, height: img.naturalHeight });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("지원하지 않는 이미지 형식이거나 손상된 파일이에요."));
    };
    img.src = url;
  });
}
