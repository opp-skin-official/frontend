"use client";

import type { FaceLandmarker, NormalizedLandmark } from "@mediapipe/tasks-vision";
import type { PhotoSlotKey } from "@/lib/image-resize";

const MEDIAPIPE_WASM_CDN =
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/wasm";
const FACE_LANDMARKER_MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";

export type PoseStatus = "ready" | "adjust" | "missing";

export type FacePoseEvaluation = {
  status: PoseStatus;
  /** 사용자에게 실시간으로 보여 줄 핵심 코칭 문구 */
  instruction: string;
  /** 보조 세부 안내 */
  subInstruction?: string;
  /** 감지된 좌우 회전 각도 (양수: 왼쪽 볼 노출 / 음수: 오른쪽 볼 노출, 정면 ≈ 0°) */
  yawDeg: number;
  /** 상하 각도 (양수: 고개 숙임 / 음수: 고개 듦) */
  pitchDeg: number;
  /** 좌우 기울임 각도 */
  rollDeg: number;
  /** 화면 대비 얼굴 높이 비율 (0~1) */
  faceHeightRatio: number;
  /** 평균 밝기 (0~255) */
  brightness?: number;
};

let videoLandmarkerPromise: Promise<FaceLandmarker | null> | null = null;
let imageLandmarkerPromise: Promise<FaceLandmarker | null> | null = null;

export async function getVideoFaceLandmarker(): Promise<FaceLandmarker | null> {
  if (!videoLandmarkerPromise) {
    videoLandmarkerPromise = createLandmarker("VIDEO").catch(() => {
      videoLandmarkerPromise = null;
      return null;
    });
  }
  return videoLandmarkerPromise;
}

export async function getImageFaceLandmarker(): Promise<FaceLandmarker | null> {
  if (!imageLandmarkerPromise) {
    imageLandmarkerPromise = createLandmarker("IMAGE").catch(() => {
      imageLandmarkerPromise = null;
      return null;
    });
  }
  return imageLandmarkerPromise;
}

/**
 * MediaPipe WASM(Emscripten)은 내부 C++ TFLite의 단순 안내 로그("INFO: Created TensorFlow Lite XNNPACK...")까지
 * stderr -> console.error로 출력하여 Next.js 개발 모드에서 가짜 '1 Issue' 배지를 띄운다.
 * 실제 에러는 그대로 유지하고 TFLite 정보성 로그만 필터링한다.
 */
function isBenignTfliteInfoLog(args: unknown[]): boolean {
  const first = typeof args[0] === "string" ? args[0] : "";
  return (
    first.startsWith("INFO: Created TensorFlow Lite") ||
    first.includes("XNNPACK delegate") ||
    /^I\d{4}\s/.test(first) ||
    /^W\d{4}\s.*feedback_manager/.test(first)
  );
}

let consoleFilterInstalled = false;

function ensureBenignTfliteLogFilter() {
  if (consoleFilterInstalled || typeof window === "undefined") return;
  consoleFilterInstalled = true;
  const origError = console.error;
  console.error = (...args: unknown[]) => {
    if (isBenignTfliteInfoLog(args)) return;
    origError.apply(console, args);
  };
}

async function createLandmarker(runningMode: "VIDEO" | "IMAGE"): Promise<FaceLandmarker> {
  ensureBenignTfliteLogFilter();
  const vision = await import("@mediapipe/tasks-vision");
  const filesetResolver = await vision.FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_CDN);
  return vision.FaceLandmarker.createFromOptions(filesetResolver, {
    baseOptions: {
      modelAssetPath: FACE_LANDMARKER_MODEL_URL,
      delegate: "GPU",
    },
    runningMode,
    numFaces: 1,
    outputFacialTransformationMatrixes: true,
  });
}

/**
 * 비디오 프레임 또는 정적 이미지의 랜드마크 + 변환 행렬로부터
 * 슬롯(정면 / 좌측 30° / 우측 30°)에 맞는 위치·거리·각도·수평 상태를 판정한다.
 */
export function evaluateFacePose(
  landmarks: NormalizedLandmark[] | undefined,
  matrixData: Float32Array | number[] | undefined,
  slot: PhotoSlotKey,
  options?: { brightness?: number; isStaticUpload?: boolean },
): FacePoseEvaluation {
  const brightness = options?.brightness;
  const isUpload = options?.isStaticUpload === true;

  if (!landmarks || landmarks.length < 455) {
    return {
      status: "missing",
      instruction: isUpload
        ? "사진에서 얼굴이 뚜렷하게 인식되지 않아요."
        : "얼굴 전체가 가이드 선 안에 들어오게 맞춰주세요",
      subInstruction: "앞머리나 마스크로 가리지 않고 밝은 조명을 마주 봐 주세요.",
      yawDeg: 0,
      pitchDeg: 0,
      rollDeg: 0,
      faceHeightRatio: 0,
      brightness,
    };
  }

  // 조도 체크 (너무 어두운 경우)
  if (brightness != null && brightness < 52) {
    return {
      status: "adjust",
      instruction: "조명이 너무 어두워요. 밝은 곳을 마주 보고 찍어주세요",
      subInstruction: "역광을 피하고 정면에서 빛이 들어오면 피부 분석이 정확해져요.",
      yawDeg: 0,
      pitchDeg: 0,
      rollDeg: 0,
      faceHeightRatio: 0,
      brightness,
    };
  }

  // 바운딩 박스 계산
  let minX = 1;
  let maxX = 0;
  let minY = 1;
  let maxY = 0;
  for (const lm of landmarks) {
    if (lm.x < minX) minX = lm.x;
    if (lm.x > maxX) maxX = lm.x;
    if (lm.y < minY) minY = lm.y;
    if (lm.y > maxY) maxY = lm.y;
  }

  const faceWidthRatio = maxX - minX;
  const faceHeightRatio = maxY - minY;
  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;

  // 핵심 해부학 랜드마크 (비미러 원본 기준)
  // 1: 코끝, 168: 미간(평면 중심), 234: 오른쪽 볼 외곽, 454: 왼쪽 볼 외곽
  // 133: 오른쪽 눈 안쪽 꼬리, 33: 오른쪽 눈 바깥 꼬리
  // 362: 왼쪽 눈 안쪽 꼬리, 263: 왼쪽 눈 바깥 꼬리
  const noseTip = landmarks[1];
  const noseBridge = landmarks[168];
  const rightCheek = landmarks[234];
  const leftCheek = landmarks[454];
  const rightEyeInner = landmarks[133];
  const rightEyeOuter = landmarks[33];
  const leftEyeInner = landmarks[362];
  const leftEyeOuter = landmarks[263];
  const forehead = landmarks[10];
  const chin = landmarks[152];

  // 미간(168, 코 돌출 시차 없음) 기준 양쪽 볼의 순수 가로(X축) 폭 비교
  const rightSpanX = Math.max(0.001, noseBridge.x - rightCheek.x);
  const leftSpanX = Math.max(0.001, leftCheek.x - noseBridge.x);
  const totalSpanX = rightSpanX + leftSpanX;
  // 양수(+): 왼쪽 볼이 넓게 보임 (고개를 오른쪽으로 돌림 -> left 슬롯 방향)
  // 음수(-): 오른쪽 볼이 넓게 보임 (고개를 왼쪽으로 돌림 -> right 슬롯 방향)
  const horizAsymmetry = Math.max(-0.98, Math.min(0.98, (leftSpanX - rightSpanX) / totalSpanX));
  const geomYawDeg = (Math.asin(horizAsymmetry) * 180) / Math.PI;

  // 3D 변환 행렬과 순수 수평 비대칭 각도 중 더 보수적인(덜 돌아갔다고 판단하는) 값을 채택해 정면 오인식 원천 차단!
  let yawDeg = geomYawDeg;
  let pitchDeg = 0;
  let rollDeg =
    (Math.atan2(leftEyeOuter.y - rightEyeOuter.y, leftEyeOuter.x - rightEyeOuter.x) * 180) /
    Math.PI;

  if (matrixData && matrixData.length >= 16) {
    const m00 = matrixData[0];
    const m10 = matrixData[1];
    const m02 = matrixData[8];
    const m12 = matrixData[9];
    const m22 = matrixData[10];

    const matrixAbsYaw = Math.abs((Math.atan2(m02, Math.hypot(m12, m22)) * 180) / Math.PI);
    const sign = horizAsymmetry >= 0 ? 1 : -1;
    // 행렬 각도와 기하학 각도 중 작은 값(보수적 기준)을 사용해 정면에서 절대 높은 각도가 나오지 않도록 보장
    yawDeg = sign * Math.min(matrixAbsYaw, Math.abs(geomYawDeg) * 1.15);
    pitchDeg = (Math.atan2(-m12, Math.abs(m22)) * 180) / Math.PI;
    rollDeg = (Math.atan2(m10, m00) * 180) / Math.PI;
  } else {
    const upperH = Math.hypot(noseTip.x - forehead.x, noseTip.y - forehead.y);
    const lowerH = Math.hypot(chin.x - noseTip.x, chin.y - noseTip.y);
    pitchDeg = ((upperH - lowerH) / Math.max(0.001, upperH + lowerH)) * 65;
  }

  const roundedAbsYaw = Math.round(Math.abs(yawDeg));

  // 1. 얼굴 잘림 / 중앙 이탈 체크 (실시간 촬영일 때 더 엄격하게 가이드)
  const margin = isUpload ? 0.01 : 0.03;
  if (minX < margin || maxX > 1 - margin || minY < margin || maxY > 1 - margin) {
    return {
      status: "adjust",
      instruction: isUpload
        ? "얼굴 가장자리가 사진 밖으로 잘렸어요."
        : "얼굴 전체가 가이드 선 안에 다 들어오게 맞춰주세요",
      subInstruction: "이마부터 턱 끝까지 모두 화면 안에 들어와야 3D 두상이 정확해져요.",
      yawDeg,
      pitchDeg,
      rollDeg,
      faceHeightRatio,
      brightness,
    };
  }

  // 2. 얼굴 크기(카메라 거리) 체크 — 약 30cm 거리(이마·정수리·턱선이 여유 있게 다 들어오는 클로즈업) 범위(42% ~ 66%)
  const minHeightRatio = isUpload ? 0.35 : 0.42;
  const minWidthRatio = isUpload ? 0.24 : 0.28;
  const maxHeightRatio = isUpload ? 0.82 : 0.66;
  if (faceHeightRatio < minHeightRatio || faceWidthRatio < minWidthRatio) {
    return {
      status: "adjust",
      instruction: isUpload
        ? "얼굴이 멀리 찍혔어요. 조금 더 가까이 찍은 사진을 골라주세요."
        : "얼굴이 멀어요! 가이드 타원에 맞게 조금 더 가까이 와주세요",
      subInstruction: "피부 결과 트러블이 잘 보이도록 가이드 선 크기에 맞춰주세요.",
      yawDeg,
      pitchDeg,
      rollDeg,
      faceHeightRatio,
      brightness,
    };
  }
  if (faceHeightRatio > maxHeightRatio) {
    return {
      status: "adjust",
      instruction: isUpload
        ? "얼굴이 너무 가깝게 찍혔어요. 정수리와 턱선이 다 나온 사진을 골라주세요."
        : "조금 가까워요! 5cm 정도만 살짝 뒤로 물러나 주세요",
      subInstruction: "머리 위쪽과 양쪽 귀, 턱선이 잘리지 않게 여유를 두면 3D가 더 깔끔해져요.",
      yawDeg,
      pitchDeg,
      rollDeg,
      faceHeightRatio,
      brightness,
    };
  }

  // 3. 화면 중앙 정렬 체크 (실시간 카메라)
  if (!isUpload && (Math.abs(centerX - 0.5) > 0.13 || Math.abs(centerY - 0.49) > 0.14)) {
    return {
      status: "adjust",
      instruction: "얼굴을 화면 정가운데 가이드 선 안에 맞춰주세요",
      yawDeg,
      pitchDeg,
      rollDeg,
      faceHeightRatio,
      brightness,
    };
  }

  // 4. 고개 좌우 기울임(Roll) 체크
  if (Math.abs(rollDeg) > 13) {
    return {
      status: "adjust",
      instruction: "고개가 기울어졌어요. 수평에 맞게 반듯하게 세워주세요",
      yawDeg,
      pitchDeg,
      rollDeg,
      faceHeightRatio,
      brightness,
    };
  }

  // 5. 상하 각도(Pitch) 과도함 체크
  if (Math.abs(pitchDeg) > 18) {
    return {
      status: "adjust",
      instruction:
        pitchDeg > 0
          ? "고개가 숙여졌어요. 턱을 살짝 들어 정면 높이를 맞춰주세요"
          : "고개가 너무 들렸어요. 턱을 살짝 당겨주세요",
      yawDeg,
      pitchDeg,
      rollDeg,
      faceHeightRatio,
      brightness,
    };
  }

  // 6. 슬롯별 좌우 회전 각도(Yaw) 정밀 코칭!
  if (slot === "front") {
    if (Math.abs(yawDeg) > 13) {
      return {
        status: "adjust",
        instruction: isUpload
          ? `고개가 옆으로 약 ${roundedAbsYaw}° 돌아간 사진이에요.`
          : "고개가 돌아가 있어요. 정면 카메라를 똑바로 바라봐 주세요",
        subInstruction: "정면 슬롯에는 양쪽 귀와 볼이 대칭으로 보이는 정면 사진이 필요해요.",
        yawDeg,
        pitchDeg,
        rollDeg,
        faceHeightRatio,
        brightness,
      };
    }
    return {
      status: "ready",
      instruction: isUpload
        ? "정면 구도와 각도가 알맞게 확인됐어요!"
        : "완벽해요! 정면 각도가 딱 맞습니다",
      subInstruction: "흔들리지 않게 그대로 촬영 버튼을 눌러주세요.",
      yawDeg,
      pitchDeg,
      rollDeg,
      faceHeightRatio,
      brightness,
    };
  }

  // 좌·우 측면 슬롯 3중 하드 게이트(Hard Gate):
  // 1) 미간 기준 넓은 볼 가로폭이 반대쪽 볼 가로폭의 최소 2.6배 이상 (narrowSpanX / wideSpanX <= 0.38)
  // 2) 코끝(noseTip.x)이 돌아간 쪽 눈 안쪽 꼬리(133 / 362)를 완전히 넘어가야 함 (정면 볼 때는 물리적으로 절대 불가능!)
  // 3) 보수적 회전각 yawDeg >= 27° (우측 29°)
  const MIN_LEFT_YAW_DEG = 27;
  const MIN_RIGHT_YAW_DEG = 29;
  const MAX_SIDE_YAW_DEG = 56;
  const spanRatio =
    slot === "left" ? rightSpanX / leftSpanX : leftSpanX / rightSpanX;
  const nosePassedInnerEye =
    slot === "left"
      ? noseTip.x <= rightEyeInner.x
      : noseTip.x >= leftEyeInner.x;

  if (slot === "left") {
    // left 슬롯 = 왼쪽 볼·턱선 촬영 -> yawDeg > 0 이어야 함
    if (yawDeg < -8) {
      return {
        status: "adjust",
        instruction: isUpload
          ? "반대쪽(오른쪽 볼)이 찍힌 사진이에요!"
          : "반대 방향이에요! 왼쪽 볼이 보이도록 반대쪽으로 돌려주세요",
        subInstruction: "고개를 오른쪽으로 확실히 돌려 왼쪽 볼과 턱선을 보여주세요.",
        yawDeg,
        pitchDeg,
        rollDeg,
        faceHeightRatio,
        brightness,
      };
    }
    if (!nosePassedInnerEye || spanRatio > 0.38 || yawDeg < MIN_LEFT_YAW_DEG) {
      return {
        status: "adjust",
        instruction: isUpload
          ? `고개가 덜 돌아간 사진이에요 (현재 약 ${Math.max(0, roundedAbsYaw)}° / 권장 30~40°).`
          : `고개를 오른쪽으로 더 돌려주세요 (${Math.max(0, roundedAbsYaw)}° / 목표 35°)`,
        subInstruction: "정면에서는 찍히지 않아요. 왼쪽 볼이 넓게 보이도록 확실히 돌려주세요.",
        yawDeg,
        pitchDeg,
        rollDeg,
        faceHeightRatio,
        brightness,
      };
    }
    if (yawDeg > MAX_SIDE_YAW_DEG) {
      return {
        status: "adjust",
        instruction: isUpload
          ? `고개가 너무 많이 돌아간 옆모습이에요 (약 ${roundedAbsYaw}°).`
          : `너무 많이 돌렸어요! 정면 쪽으로 살짝 되돌려 주세요 (${roundedAbsYaw}°)`,
        subInstruction: "완전 옆모습(90°)보다는 반대쪽 눈 끝이 살짝 보이는 각도가 좋아요.",
        yawDeg,
        pitchDeg,
        rollDeg,
        faceHeightRatio,
        brightness,
      };
    }
    return {
      status: "ready",
      instruction: isUpload
        ? `좌측 측면 각도가 잘 맞아요! (감지 각도 약 ${roundedAbsYaw}°)`
        : `완벽해요! 좌측 각도가 딱 맞습니다 (${roundedAbsYaw}°)`,
      subInstruction: "그대로 멈추고 촬영해 주세요.",
      yawDeg,
      pitchDeg,
      rollDeg,
      faceHeightRatio,
      brightness,
    };
  }

  // right 슬롯 = 오른쪽 볼·턱선 촬영 -> yawDeg < 0 이어야 함
  const rightTurnDeg = -yawDeg;
  if (rightTurnDeg < -8) {
    return {
      status: "adjust",
      instruction: isUpload
        ? "반대쪽(왼쪽 볼)이 찍힌 사진이에요!"
        : "반대 방향이에요! 오른쪽 볼이 보이도록 반대쪽으로 돌려주세요",
      subInstruction: "고개를 왼쪽으로 확실히 돌려 오른쪽 볼과 턱선을 보여주세요.",
      yawDeg,
      pitchDeg,
      rollDeg,
      faceHeightRatio,
      brightness,
    };
  }
  if (!nosePassedInnerEye || spanRatio > 0.36 || rightTurnDeg < MIN_RIGHT_YAW_DEG) {
    return {
      status: "adjust",
      instruction: isUpload
        ? `고개가 덜 돌아간 사진이에요 (현재 약 ${Math.max(0, roundedAbsYaw)}° / 권장 35~45°).`
        : `고개를 왼쪽으로 더 돌려주세요 (${Math.max(0, roundedAbsYaw)}° / 목표 35°)`,
      subInstruction: "정면에서는 찍히지 않아요. 오른쪽 볼이 넓게 보이도록 확실히 돌려주세요.",
      yawDeg,
      pitchDeg,
      rollDeg,
      faceHeightRatio,
      brightness,
    };
  }
  if (rightTurnDeg > MAX_SIDE_YAW_DEG) {
    return {
      status: "adjust",
      instruction: isUpload
        ? `고개가 너무 많이 돌아간 옆모습이에요 (약 ${roundedAbsYaw}°).`
        : `너무 많이 돌렸어요! 정면 쪽으로 살짝 되돌려 주세요 (${roundedAbsYaw}°)`,
      subInstruction: "완전 옆모습(90°)보다는 반대쪽 눈 끝이 살짝 보이는 각도가 좋아요.",
      yawDeg,
      pitchDeg,
      rollDeg,
      faceHeightRatio,
      brightness,
    };
  }

  return {
    status: "ready",
    instruction: isUpload
      ? `우측 측면 각도가 잘 맞아요! (감지 각도 약 ${roundedAbsYaw}°)`
      : `완벽해요! 우측 각도가 딱 맞습니다 (${roundedAbsYaw}°)`,
    subInstruction: "그대로 멈추고 촬영해 주세요.",
    yawDeg,
    pitchDeg,
    rollDeg,
    faceHeightRatio,
    brightness,
  };
}

/**
 * 갤러리/파일에서 선택한 정적 이미지의 얼굴 각도·구도·밝기를 검사한다.
 * 모델 로드가 불가능한 오프라인 환경에서는 null을 반환해 업로드를 막지 않는다.
 */
export async function analyzeUploadedPhotoPose(
  dataUrl: string,
  slot: PhotoSlotKey,
): Promise<FacePoseEvaluation | null> {
  const landmarker = await getImageFaceLandmarker();
  if (!landmarker) return null;

  const img = await new Promise<HTMLImageElement | null>((resolve) => {
    const el = new window.Image();
    el.onload = () => resolve(el);
    el.onerror = () => resolve(null);
    el.src = dataUrl;
  });
  if (!img) return null;

  const brightness = sampleSourceBrightness(img, img.naturalWidth, img.naturalHeight);
  const result = landmarker.detect(img);
  const landmarks = result.faceLandmarks?.[0];
  const matrixData = result.facialTransformationMatrixes?.[0]?.data;

  return evaluateFacePose(landmarks, matrixData, slot, {
    brightness,
    isStaticUpload: true,
  });
}

/** 작은 오프스크린 캔버스(48x48)로 프레임 평균 밝기(0~255)를 초고속 측정 */
let brightnessCanvas: HTMLCanvasElement | null = null;

export function sampleSourceBrightness(
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
): number | undefined {
  if (typeof document === "undefined" || srcW === 0 || srcH === 0) return undefined;
  if (!brightnessCanvas) {
    brightnessCanvas = document.createElement("canvas");
    brightnessCanvas.width = 48;
    brightnessCanvas.height = 48;
  }
  const ctx = brightnessCanvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return undefined;
  ctx.drawImage(source, 0, 0, 48, 48);
  const pixels = ctx.getImageData(0, 0, 48, 48).data;
  let sum = 0;
  const count = pixels.length / 4;
  for (let i = 0; i < pixels.length; i += 4) {
    sum += 0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2];
  }
  return Math.round(sum / count);
}
