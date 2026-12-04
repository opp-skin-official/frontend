"use client";

import { Camera, Check, RefreshCw, Sparkles, Upload, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  evaluateFacePose,
  type FacePoseEvaluation,
  getVideoFaceLandmarker,
  sampleSourceBrightness,
} from "@/lib/face-pose-guide";
import {
  PHOTO_SLOTS,
  type PhotoSlotKey,
  type ResizedPhoto,
  resizePhotoForModelA,
} from "@/lib/image-resize";
import { cn } from "@/lib/utils";

type Props = {
  open: boolean;
  mode: "1-view" | "3-view";
  initialSlot: PhotoSlotKey;
  existingPhotos: Partial<Record<PhotoSlotKey, ResizedPhoto>>;
  onCapturePhoto: (slot: PhotoSlotKey, photo: ResizedPhoto, evaluation?: FacePoseEvaluation) => void;
  onRequestFilePick: (slot: PhotoSlotKey) => void;
  onClose: () => void;
};

const AUTO_SHUTTER_HOLD_MS = 1250;
const SLOT_SWITCH_COOLDOWN_MS = 1000;

/**
 * 인앱 실시간 얼굴 각도·구도 가이드 카메라 모달
 * - 정면(0°) / 좌측 30° / 우측 30° 슬롯별 맞춤 실루엣 SVG 가이드라인 및 방향 화살표
 * - 실시간 각도 게이지 바(-45° ~ +45°)로 현재 고개 각도와 목표 각도 범위를 직관적으로 표시
 * - 각도가 맞으면 자동 촬영(옵션) 또는 수동 셔터 촬영 후 다음 각도 슬롯으로 자동 이동
 */
export function GuidedCameraModal(props: Props) {
  if (!props.open) return null;
  return <GuidedCameraSession {...props} />;
}

function GuidedCameraSession({
  mode,
  initialSlot,
  existingPhotos,
  onCapturePhoto,
  onRequestFilePick,
  onClose,
}: Props) {
  const slots = mode === "3-view" ? PHOTO_SLOTS : PHOTO_SLOTS.slice(0, 1);
  const [activeSlot, setActiveSlot] = useState<PhotoSlotKey>(initialSlot);
  const [facingMode, setFacingMode] = useState<"user" | "environment">("user");
  const [autoShutter, setAutoShutter] = useState(true);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [detectorReady, setDetectorReady] = useState(false);
  const [pose, setPose] = useState<FacePoseEvaluation>({
    status: "missing",
    instruction: "카메라와 AI 얼굴 가이드를 준비하고 있어요...",
    yawDeg: 0,
    pitchDeg: 0,
    rollDeg: 0,
    faceHeightRatio: 0,
  });
  const [holdProgress, setHoldProgress] = useState(0);
  const [capturingNow, setCapturingNow] = useState(false);
  const [flashEffect, setFlashEffect] = useState(false);

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const activeSlotRef = useRef<PhotoSlotKey>(activeSlot);
  const readySinceRef = useRef<number | null>(null);
  const cooldownUntilRef = useRef<number>(0);
  const triggerCaptureRef = useRef<(() => Promise<void>) | null>(null);

  const selectSlot = useCallback((nextSlot: PhotoSlotKey) => {
    activeSlotRef.current = nextSlot;
    readySinceRef.current = null;
    cooldownUntilRef.current = performance.now() + SLOT_SWITCH_COOLDOWN_MS;
    setHoldProgress(0);
    setPose({
      status: "adjust",
      instruction:
        nextSlot === "front"
          ? "정면 카메라를 똑바로 바라봐 주세요"
          : nextSlot === "left"
            ? "왼쪽 볼이 보이도록 고개를 오른쪽으로 돌려주세요"
            : "오른쪽 볼이 보이도록 고개를 왼쪽으로 돌려주세요",
      yawDeg: 0,
      pitchDeg: 0,
      rollDeg: 0,
      faceHeightRatio: 0,
    });
    setActiveSlot(nextSlot);
  }, []);

  // 카메라 스트림 연결 (마운트 시 연결, 언마운트/카메라 전환 시 트랙 해제)
  useEffect(() => {
    let cancelled = false;

    void (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        if (!cancelled) {
          setCameraError("이 브라우저에서는 카메라 직접 촬영을 지원하지 않아요.");
        }
        return;
      }
      try {
        const mediaStream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode,
            width: { ideal: 1280 },
            height: { ideal: 1600 },
          },
        });
        if (cancelled) {
          mediaStream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = mediaStream;
        const video = videoRef.current;
        if (video) {
          video.srcObject = mediaStream;
          await video.play().catch(() => undefined);
          if (!cancelled) {
            setCameraError(null);
            setCameraReady(true);
          }
        }
      } catch {
        if (!cancelled) {
          setCameraReady(false);
          setCameraError(
            "카메라 권한이 거부되었거나 연결된 카메라를 찾지 못했어요. 권한을 허용하거나 앨범에서 사진을 골라주세요.",
          );
        }
      }
    })();

    return () => {
      cancelled = true;
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, [facingMode]);

  // 현재 비디오 프레임 캡처 및 다음 슬롯 전환
  const captureCurrentFrame = useCallback(async () => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0 || capturingNow) return;

    setCapturingNow(true);
    setFlashEffect(true);
    window.setTimeout(() => setFlashEffect(false), 180);

    try {
      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      // 주의: 화면 프리뷰는 셀카 거울(-scale-x-100)로 보여 주지만,
      // 실제 AI 서버 전송용 원본 이미지는 좌우 반전 없는 정방향으로 캡처한다!
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), "image/jpeg", 0.92),
      );
      if (!blob) return;

      const currentSlot = activeSlotRef.current;
      const file = new File([blob], `${currentSlot}.jpg`, { type: "image/jpeg" });
      const resized = await resizePhotoForModelA(file, currentSlot);
      onCapturePhoto(currentSlot, resized, pose);

      // 3장 모드일 때 아직 안 찍은 다음 슬롯이 있으면 자동으로 넘어가고, 모두 채워졌으면 모달 종료
      const updatedMap = { ...existingPhotos, [currentSlot]: resized };
      const nextEmpty = slots.find((s) => !updatedMap[s.key]);
      if (nextEmpty) {
        selectSlot(nextEmpty.key);
      } else {
        onClose();
      }
    } finally {
      setCapturingNow(false);
    }
  }, [capturingNow, existingPhotos, onCapturePhoto, onClose, pose, selectSlot, slots]);

  useEffect(() => {
    triggerCaptureRef.current = captureCurrentFrame;
  }, [captureCurrentFrame]);

  // 실시간 MediaPipe 얼굴 각도 감지 루프 (~15fps 스로틀로 배터리·발열 절약)
  useEffect(() => {
    if (!cameraReady) return;

    let cancelled = false;
    let rafId = 0;
    let lastDetectMs = 0;

    void (async () => {
      const landmarker = await getVideoFaceLandmarker();
      if (cancelled) return;
      setDetectorReady(Boolean(landmarker));

      if (!landmarker) {
        setPose({
          status: "adjust",
          instruction: "가이드 선에 얼굴과 각도를 맞춘 뒤 촬영 버튼을 눌러주세요",
          yawDeg: 0,
          pitchDeg: 0,
          rollDeg: 0,
          faceHeightRatio: 0.5,
        });
        return;
      }

      const tick = (now: number) => {
        if (cancelled) return;
        rafId = window.requestAnimationFrame(tick);

        if (now - lastDetectMs < 66) return; // 약 15fps
        lastDetectMs = now;

        const video = videoRef.current;
        if (!video || video.readyState < 2 || video.videoWidth === 0) return;

        const brightness = sampleSourceBrightness(video, video.videoWidth, video.videoHeight);
        let evalResult: FacePoseEvaluation;
        try {
          const detection = landmarker.detectForVideo(video, performance.now());
          evalResult = evaluateFacePose(
            detection.faceLandmarks?.[0],
            detection.facialTransformationMatrixes?.[0]?.data,
            activeSlotRef.current,
            { brightness, isStaticUpload: false },
          );
        } catch {
          return;
        }

        setPose(evalResult);

        const pastCooldown = performance.now() >= cooldownUntilRef.current;
        if (autoShutter && pastCooldown && evalResult.status === "ready") {
          if (readySinceRef.current == null) {
            readySinceRef.current = now;
          }
          const elapsed = now - readySinceRef.current;
          const pct = Math.min(100, Math.round((elapsed / AUTO_SHUTTER_HOLD_MS) * 100));
          setHoldProgress(pct);
          if (elapsed >= AUTO_SHUTTER_HOLD_MS) {
            readySinceRef.current = null;
            setHoldProgress(0);
            void triggerCaptureRef.current?.();
          }
        } else {
          readySinceRef.current = null;
          setHoldProgress(0);
        }
      };

      rafId = window.requestAnimationFrame(tick);
    })();

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
    };
  }, [cameraReady, autoShutter]);

  const isMirrored = facingMode === "user";
  const strokeColor =
    pose.status === "ready"
      ? "#C6F285"
      : pose.status === "adjust"
        ? "#FFE07D"
        : "rgba(255,255,255,0.65)";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="얼굴 가이드 카메라 촬영"
      className="fixed inset-0 z-50 flex flex-col bg-black text-white"
    >
      {/* 상단 컨트롤 바 */}
      <div className="relative z-20 flex items-center justify-between px-4 pt-4 pb-2">
        <button
          type="button"
          onClick={onClose}
          aria-label="카메라 닫기"
          className="flex size-10 items-center justify-center rounded-full bg-white/15 backdrop-blur-xs"
        >
          <X className="size-5" />
        </button>

        {/* 촬영 슬롯 탭 (정면 / 좌측 30° / 우측 30°) */}
        <div className="flex items-center gap-1.5 rounded-full bg-white/15 p-1 backdrop-blur-xs">
          {slots.map((s) => {
            const done = Boolean(existingPhotos[s.key]);
            const active = activeSlot === s.key;
            return (
              <button
                key={s.key}
                type="button"
                onClick={() => selectSlot(s.key)}
                className={cn(
                  "flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium transition-colors",
                  active
                    ? "bg-[#D9F0B8] font-semibold text-[#222222]"
                    : "text-white/85",
                )}
              >
                {done && <Check className="size-3 stroke-[2.5]" />}
                <span>{s.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5">
          {detectorReady && (
            <button
              type="button"
              onClick={() => setAutoShutter((v) => !v)}
              aria-pressed={autoShutter}
              className={cn(
                "flex h-9 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium backdrop-blur-xs",
                autoShutter ? "bg-[#D9F0B8] text-[#222222]" : "bg-white/15 text-white/80",
              )}
              title="각도가 맞으면 자동으로 촬영해요"
            >
              <Sparkles className="size-3" />
              자동촬영
            </button>
          )}
          <button
            type="button"
            onClick={() => setFacingMode((m) => (m === "user" ? "environment" : "user"))}
            aria-label="전면·후면 카메라 전환"
            className="flex size-10 items-center justify-center rounded-full bg-white/15 backdrop-blur-xs"
          >
            <RefreshCw className="size-4" />
          </button>
        </div>
      </div>

      {/* 중앙 비디오 + 얼굴 가이드라인 오버레이 */}
      <div className="relative flex flex-1 items-center justify-center overflow-hidden">
        {cameraError ? (
          <div className="flex max-w-[320px] flex-col items-center gap-4 px-6 text-center">
            <p className="type-body text-white/90">{cameraError}</p>
            <button
              type="button"
              onClick={() => {
                onClose();
                onRequestFilePick(activeSlot);
              }}
              className="flex h-[48px] w-full items-center justify-center gap-2 rounded-full bg-[#D9F0B8] type-body font-semibold text-[#222222]"
            >
              <Upload className="size-4" />
              앨범에서 사진 선택하기
            </button>
          </div>
        ) : (
          <>
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              className={cn(
                "size-full object-cover",
                isMirrored && "-scale-x-100",
              )}
            />

            {/* 셔터 플래시 효과 */}
            {flashEffect && <div className="pointer-events-none absolute inset-0 bg-white/75" />}

            {/* 얼굴 타원 실루엣 + 눈 수평선 + 슬롯별 코 중심선/회전 방향 화살표 SVG */}
            <FaceGuideSvgOverlay slot={activeSlot} strokeColor={strokeColor} status={pose.status} />

            {/* 상단 실시간 코칭 말풍선 배너 */}
            <div className="pointer-events-none absolute inset-x-4 top-4 flex flex-col items-center gap-2 text-center">
              <div
                className={cn(
                  "max-w-[340px] rounded-[18px] px-4 py-2.5 shadow-lg backdrop-blur-md transition-colors",
                  pose.status === "ready"
                    ? "bg-[#D9F0B8]/95 text-[#1E2B12]"
                    : "bg-black/65 text-white",
                )}
              >
                <p className="text-[14px] leading-snug font-semibold">{pose.instruction}</p>
                {pose.subInstruction && (
                  <p
                    className={cn(
                      "mt-0.5 text-[11px]",
                      pose.status === "ready" ? "text-[#2E401B]" : "text-white/75",
                    )}
                  >
                    {pose.subInstruction}
                  </p>
                )}
              </div>

              {/* 실시간 고개 좌우 각도 수평계 바 (검출 중일 때 표시) */}
              {detectorReady && pose.status !== "missing" && (
                <AngleMeterBar slot={activeSlot} yawDeg={pose.yawDeg} isMirrored={isMirrored} />
              )}
            </div>
          </>
        )}
      </div>

      {/* 하단 셔터 및 앨범 선택 바 */}
      {!cameraError && (
        <div className="relative z-20 flex flex-col items-center gap-3 bg-gradient-to-t from-black/90 via-black/65 to-transparent px-6 pt-4 pb-8">
          <p className="text-xs text-white/75">
            {activeSlot === "front"
              ? "안경·앞머리를 치우고 무표정으로 정면을 바라봐 주세요"
              : activeSlot === "left"
                ? "왼쪽 볼과 턱선이 잘 보이도록 고개를 오른쪽으로 30° 돌려주세요"
                : "오른쪽 볼과 턱선이 잘 보이도록 고개를 왼쪽으로 30° 돌려주세요"}
          </p>

          <div className="flex w-full max-w-[320px] items-center justify-between">
            <button
              type="button"
              onClick={() => {
                onClose();
                onRequestFilePick(activeSlot);
              }}
              className="flex h-11 items-center gap-1.5 rounded-full bg-white/15 px-4 text-xs font-medium text-white backdrop-blur-xs"
            >
              <Upload className="size-3.5" />
              앨범 선택
            </button>

            {/* 셔터 버튼: AI 가이드 동작 중에는 각도가 정확히 맞았을 때(ready)만 활성화되어 정면 오촬영 원천 차단 */}
            <button
              type="button"
              disabled={
                !cameraReady ||
                capturingNow ||
                (detectorReady && pose.status !== "ready")
              }
              onClick={() => void captureCurrentFrame()}
              aria-label="사진 촬영"
              className={cn(
                "relative flex size-[74px] items-center justify-center rounded-full transition-opacity",
                detectorReady && pose.status !== "ready" && "cursor-not-allowed opacity-40",
              )}
            >
              <svg className="absolute inset-0 size-full -rotate-90" viewBox="0 0 74 74">
                <circle
                  cx="37"
                  cy="37"
                  r="34"
                  fill="none"
                  stroke="rgba(255,255,255,0.35)"
                  strokeWidth="4"
                />
                {holdProgress > 0 && (
                  <circle
                    cx="37"
                    cy="37"
                    r="34"
                    fill="none"
                    stroke="#C6F285"
                    strokeWidth="4"
                    strokeDasharray={2 * Math.PI * 34}
                    strokeDashoffset={2 * Math.PI * 34 * (1 - holdProgress / 100)}
                  />
                )}
              </svg>
              <span
                className={cn(
                  "flex size-[58px] items-center justify-center rounded-full transition-transform active:scale-95",
                  pose.status === "ready" ? "bg-[#D9F0B8] text-[#222222]" : "bg-white text-[#222222]",
                )}
              >
                <Camera className="size-6" />
              </span>
            </button>

            <div className="w-[88px] text-right text-xs text-white/70">
              {slots.filter((s) => Boolean(existingPhotos[s.key])).length}/{slots.length} 완료
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * 슬롯별 얼굴 가이드 SVG 오버레이:
 * - 정면: 중앙 수직선 + 눈 수평선
 * - 좌측 30° (셀카 거울 화면 기준 고개를 화면 오른쪽으로 회전): 코 중심축을 우측으로 이동 + 우향 회전 가이드 화살표
 * - 우측 30° (셀카 거울 화면 기준 고개를 화면 왼쪽으로 회전): 코 중심축을 좌측으로 이동 + 좌향 회전 가이드 화살표
 */
function FaceGuideSvgOverlay({
  slot,
  strokeColor,
  status,
}: {
  slot: PhotoSlotKey;
  strokeColor: string;
  status: FacePoseEvaluation["status"];
}) {
  // 뷰박스 360 x 480 기준 적정 거리(약 30cm, 정수리·귀·턱선이 안 잘리는 크기 rx=106, ry=142)
  const noseAxisX = slot === "front" ? 180 : slot === "left" ? 238 : 112;

  return (
    <svg
      viewBox="0 0 360 480"
      className="pointer-events-none absolute inset-0 size-full"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden
    >
      <defs>
        <mask id="face-cutout-mask">
          <rect width="360" height="480" fill="white" />
          <ellipse cx="180" cy="240" rx="106" ry="142" fill="black" />
        </mask>
      </defs>

      {/* 바깥 어두운 비네팅 영역 */}
      <rect width="360" height="480" fill="rgba(0,0,0,0.48)" mask="url(#face-cutout-mask)" />

      {/* 얼굴 외곽 가이드 타원 */}
      <ellipse
        cx="180"
        cy="240"
        rx="106"
        ry="142"
        fill="none"
        stroke={strokeColor}
        strokeWidth={status === "ready" ? 3.5 : 2.4}
        strokeDasharray={status === "ready" ? undefined : "8 6"}
      />

      {/* 눈 높이 수평 가이드선 */}
      <line
        x1="90"
        y1="212"
        x2="270"
        y2="212"
        stroke="rgba(255,255,255,0.35)"
        strokeWidth="1.2"
        strokeDasharray="4 4"
      />

      {/* 슬롯별 코 중심축 곡선/수직선 (30° 회전 목표 위치 시각화) */}
      {slot === "front" ? (
        <line
          x1="180"
          y1="110"
          x2="180"
          y2="368"
          stroke={strokeColor}
          strokeOpacity="0.55"
          strokeWidth="1.5"
          strokeDasharray="5 5"
        />
      ) : (
        <path
          d={
            slot === "left"
              ? "M 180 102 Q 264 240 180 378"
              : "M 180 102 Q 82 240 180 378"
          }
          fill="none"
          stroke={strokeColor}
          strokeOpacity="0.7"
          strokeWidth="2"
          strokeDasharray="6 5"
        />
      )}

      {/* 코 끝 목표 포인트 마커 */}
      <circle cx={noseAxisX} cy="246" r="5" fill={strokeColor} fillOpacity="0.85" />

      {/* 측면 촬영 시 고개 회전 방향 유도 화살표 */}
      {slot === "left" && status !== "ready" && (
        <g stroke="#FFE07D" strokeWidth="2.5" fill="none" strokeLinecap="round" strokeLinejoin="round">
          <path d="M 142 414 Q 180 428 218 414" />
          <polyline points="210,407 220,414 211,422" />
        </g>
      )}
      {slot === "right" && status !== "ready" && (
        <g stroke="#FFE07D" strokeWidth="2.5" fill="none" strokeLinecap="round" strokeLinejoin="round">
          <path d="M 218 414 Q 180 428 142 414" />
          <polyline points="150,407 140,414 149,422" />
        </g>
      )}
    </svg>
  );
}

/**
 * 실시간 고개 각도 수평계:
 * - 목표 영역(정면: -12°~+12°, 좌측: +20°~+42°, 우측: -42°~-20°)을 초록 구간으로 표시하고
 * - 현재 사용자의 얼굴 회전 위치를 점으로 실시간 표시한다.
 */
function AngleMeterBar({
  slot,
  yawDeg,
  isMirrored,
}: {
  slot: PhotoSlotKey;
  yawDeg: number;
  isMirrored: boolean;
}) {
  // 거울 모드 화면에서는 고개를 오른쪽으로 돌릴 때(yawDeg > 0) 코가 화면 오른쪽으로 이동하므로 그대로 매핑 (-55° ~ +55°)
  const displayDeg = Math.max(-55, Math.min(55, isMirrored ? yawDeg : -yawDeg));
  const pointerPercent = ((displayDeg + 55) / 110) * 100;

  // 목표 범위 (%) — 28° ~ 52° 구간
  let targetLeft = 39;
  let targetWidth = 22;
  if (slot === "left") {
    targetLeft = isMirrored ? 75 : 3;
    targetWidth = 22;
  } else if (slot === "right") {
    targetLeft = isMirrored ? 3 : 75;
    targetWidth = 22;
  }

  return (
    <div className="flex w-[220px] flex-col gap-1 rounded-full bg-black/55 px-3 py-1.5 backdrop-blur-xs">
      <div className="relative h-2 w-full rounded-full bg-white/20">
        {/* 목표 각도 존 */}
        <div
          className="absolute top-0 h-full rounded-full bg-[#D9F0B8]/55"
          style={{ left: `${targetLeft}%`, width: `${targetWidth}%` }}
        />
        {/* 현재 내 얼굴 각도 마커 */}
        <div
          className="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border border-black/40 bg-white shadow-xs transition-all duration-100"
          style={{ left: `${pointerPercent}%` }}
        />
      </div>
      <div className="flex justify-between text-[10px] text-white/70">
        <span>우측 30°</span>
        <span>정면 0°</span>
        <span>좌측 30°</span>
      </div>
    </div>
  );
}
