"use client";

import {
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  ImagePlus,
  Sparkles,
  Trash2,
  User,
} from "lucide-react";
import { useRef, useState } from "react";
import {
  analyzeUploadedPhotoPose,
  type FacePoseEvaluation,
} from "@/lib/face-pose-guide";
import {
  PHOTO_SLOTS,
  type PhotoSlotKey,
  type ResizedPhoto,
  resizePhotoForModelA,
} from "@/lib/image-resize";
import type { CaptureQuality } from "@/lib/model-a";
import { cn } from "@/lib/utils";
import { GuidedCameraModal } from "./guided-camera-modal";

type Props = {
  photos: Partial<Record<PhotoSlotKey, ResizedPhoto>>;
  onChange: (next: Partial<Record<PhotoSlotKey, ResizedPhoto>>) => void;
  /** vision_ready에서 retake_recommended === true로 돌아온 경우 품질 이슈 표시 */
  qualityFeedback?: CaptureQuality | null;
  onConfirm: () => void;
  onSkip?: () => void;
};

/**
 * 명세서 2장 사진 입력 규격 + 촬영 가이드라인 + 실시간 인앱 가이드 카메라 + 앨범 사진 각도 검증 통합 컴포넌트
 */
export function PhotoCaptureStep({
  photos,
  onChange,
  qualityFeedback,
  onConfirm,
  onSkip,
}: Props) {
  const [mode, setMode] = useState<"1-view" | "3-view">("3-view");
  const [consented, setConsented] = useState(false);
  const [busySlot, setBusySlot] = useState<PhotoSlotKey | null>(null);
  const [error, setError] = useState<string | null>(null);

  // 인앱 가이드 카메라 모달 상태
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraTargetSlot, setCameraTargetSlot] = useState<PhotoSlotKey>("front");

  // 슬롯별 얼굴 각도·구도 분석 결과 (카메라 촬영 및 앨범 삽입 모두 표시)
  const [evaluations, setEvaluations] = useState<
    Partial<Record<PhotoSlotKey, FacePoseEvaluation>>
  >({});

  const fileInputRefs = useRef<Partial<Record<PhotoSlotKey, HTMLInputElement | null>>>({});

  const visibleSlots = mode === "3-view" ? PHOTO_SLOTS : PHOTO_SLOTS.slice(0, 1);
  const hasRequiredPhotos =
    mode === "1-view"
      ? Boolean(photos.front)
      : Boolean(photos.front && photos.left && photos.right);
  const canSubmit = hasRequiredPhotos && consented;
  const hasPartialSide =
    mode === "3-view" && Boolean(photos.front) && Boolean(photos.left) !== Boolean(photos.right);

  function openGuidedCamera(slot?: PhotoSlotKey) {
    const firstEmpty = visibleSlots.find((s) => !photos[s.key])?.key ?? "front";
    setCameraTargetSlot(slot ?? firstEmpty);
    setCameraOpen(true);
  }

  function triggerFilePicker(slot: PhotoSlotKey) {
    fileInputRefs.current[slot]?.click();
  }

  async function handleFile(slot: PhotoSlotKey, file?: File) {
    if (!file) return;
    setBusySlot(slot);
    setError(null);
    try {
      const resized = await resizePhotoForModelA(file, slot);
      onChange({ ...photos, [slot]: resized });

      // 앨범에서 고른 사진도 얼굴 각도·위치·밝기 자동 검증!
      const poseEval = await analyzeUploadedPhotoPose(resized.dataUrl, slot);
      if (poseEval) {
        setEvaluations((prev) => ({ ...prev, [slot]: poseEval }));
      }
    } catch (e) {
      setError((e as Error).message || "사진을 불러오지 못했어요.");
    } finally {
      setBusySlot(null);
    }
  }

  function removeSlot(slot: PhotoSlotKey) {
    const next = { ...photos };
    delete next[slot];
    onChange(next);
    setEvaluations((prev) => {
      const nextEval = { ...prev };
      delete nextEval[slot];
      return nextEval;
    });
  }

  // 현재 선택된 모드 슬롯들 중 각도/구도 조정 권고가 있는 항목 추출
  const activeWarnings = visibleSlots
    .map((s) => ({ slot: s, eval: evaluations[s.key] }))
    .filter((x) => Boolean(photos[x.slot.key]) && x.eval && x.eval.status !== "ready");

  return (
    <section className="flex flex-col gap-5 rounded-[24px] bg-surface px-5 py-6 shadow-[0_2px_16px_rgba(0,0,0,0.04)]">
      {/* 헤더 */}
      <div className="flex flex-col gap-1">
        <h3 className="type-section">얼굴 상태를 같이 볼까요?</h3>
        <p className="type-body text-muted-foreground">
          {onSkip
            ? "가이드에 맞춰 촬영하거나 앨범 사진을 넣으면 각도를 자동으로 확인해 드려요."
            : "정면·좌·우 3장을 가이드에 맞춰 찍으면 볼과 턱선까지 정밀한 3D 얼굴이 만들어져요."}
        </p>
      </div>

      {/* 서버 vision_ready 재촬영 권고 배너 */}
      {qualityFeedback?.retakeRecommended && (
        <div
          role="alert"
          className="flex flex-col gap-1.5 rounded-[16px] bg-[#FFF5F5] px-4 py-3.5"
        >
          <p className="flex items-center gap-1.5 type-body-strong text-caution">
            <AlertTriangle className="size-4 shrink-0" />
            정확한 분석을 위해 다시 촬영해 주세요
          </p>
          {qualityFeedback.issues.length > 0 ? (
            <ul className="list-disc pl-4 type-caption text-foreground">
              {qualityFeedback.issues.map((issue, idx) => (
                <li key={idx}>{issue}</li>
              ))}
            </ul>
          ) : (
            <p className="type-caption text-muted-foreground">
              밝은 조명에서 흔들림 없이 얼굴 전체가 나오도록 다시 촬영해 주세요.
            </p>
          )}
        </div>
      )}

      {/* 촬영 가이드라인 안내 박스 */}
      <div className="flex flex-col gap-2.5 rounded-[18px] bg-[#F4F5F4] px-4 py-3.5">
        <p className="flex items-center gap-1.5 type-caption font-semibold text-foreground">
          <Sparkles className="size-3.5 text-[#7CA63F]" />
          정확한 3D 얼굴 생성을 위한 촬영 가이드
        </p>
        <ul className="flex flex-col gap-1 type-caption text-muted-foreground">
          <li>· 안경·마스크를 벗고 앞머리가 이마·눈썹을 가리지 않게 해주세요.</li>
          <li>· 밝은 조명을 마주 보고 입을 다문 편안한 무표정으로 찍어주세요.</li>
          {mode === "3-view" && (
            <li>
              · 좌·우 사진은 완전 옆모습(90°)이 아닌 <strong className="text-foreground">대각선 30° 각도</strong>로 고개를 살짝만 돌려주세요.
            </li>
          )}
        </ul>
      </div>

      {/* 3장 / 1장 촬영 방식 선택 */}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => setMode("3-view")}
          className={cn(
            "flex items-center gap-2.5 rounded-[16px] px-3.5 py-3 text-left transition-colors pressable",
            mode === "3-view"
              ? "bg-brand font-semibold text-foreground"
              : "bg-[#F4F5F4] text-muted-foreground",
          )}
        >
          <span
            className={cn(
              "flex size-8 shrink-0 items-center justify-center rounded-full",
              mode === "3-view" ? "bg-surface text-foreground" : "bg-brand text-foreground",
            )}
          >
            <Camera className="size-4" />
          </span>
          <span className="flex min-w-0 flex-col">
            <span className="truncate type-caption font-semibold text-foreground">정밀 3장 촬영</span>
            <span className="truncate text-[11px] text-muted-foreground">정면 · 좌 30° · 우 30°</span>
          </span>
        </button>

        <button
          type="button"
          onClick={() => setMode("1-view")}
          className={cn(
            "flex items-center gap-2.5 rounded-[16px] px-3.5 py-3 text-left transition-colors pressable",
            mode === "1-view"
              ? "bg-brand font-semibold text-foreground"
              : "bg-[#F4F5F4] text-muted-foreground",
          )}
        >
          <span
            className={cn(
              "flex size-8 shrink-0 items-center justify-center rounded-full",
              mode === "1-view" ? "bg-surface text-foreground" : "bg-brand text-foreground",
            )}
          >
            <User className="size-4" />
          </span>
          <span className="flex min-w-0 flex-col">
            <span className="truncate type-caption font-semibold text-foreground">간편 1장 촬영</span>
            <span className="truncate text-[11px] text-muted-foreground">정면 사진만</span>
          </span>
        </button>
      </div>

      {/* 인앱 가이드 카메라 바로 열기 버튼 */}
      <button
        type="button"
        onClick={() => openGuidedCamera()}
        className="flex items-center justify-between rounded-[18px] bg-[linear-gradient(102deg,#F4F8EC_0%,#DCF2B6_100%)] px-4 py-3.5 text-left pressable"
      >
        <span className="flex items-center gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-surface text-foreground shadow-xs">
            <Camera className="size-4" />
          </span>
          <span className="flex flex-col">
            <span className="type-body-strong text-foreground">가이드 카메라로 바로 찍기</span>
            <span className="type-caption text-muted-foreground">
              화면에 얼굴 위치와 30° 회전 각도를 실시간으로 안내해 드려요
            </span>
          </span>
        </span>
        <span aria-hidden className="pl-2 text-lg text-foreground">›</span>
      </button>

      {/* 슬롯 카드 목록 (카메라 촬영 & 앨범 사진 선택 모두 지원) */}
      <div className={cn("grid gap-2.5", mode === "3-view" ? "grid-cols-3" : "grid-cols-1")}>
        {visibleSlots.map((slot) => (
          <PhotoSlotCard
            key={slot.key}
            slotKey={slot.key}
            label={slot.label}
            guide={slot.guide}
            photo={photos[slot.key]}
            evaluation={evaluations[slot.key]}
            busy={busySlot === slot.key}
            compact={mode === "3-view"}
            setInputRef={(el) => {
              fileInputRefs.current[slot.key] = el;
            }}
            onOpenCamera={() => openGuidedCamera(slot.key)}
            onPickFile={(file) => void handleFile(slot.key, file)}
            onRemove={() => removeSlot(slot.key)}
          />
        ))}
      </div>

      {/* 앨범 업로드 사진 각도·구도 실시간 판정 피드백 */}
      {activeWarnings.length > 0 && (
        <div
          role="status"
          className="flex flex-col gap-2 rounded-[16px] bg-[#FFF8EB] px-4 py-3.5"
        >
          {activeWarnings.map(({ slot, eval: ev }) => (
            <div key={slot.key} className="flex flex-col gap-1 type-caption">
              <p className="flex items-center gap-1.5 font-semibold text-[#9A6200]">
                <AlertTriangle className="size-3.5 shrink-0" />
                {slot.label} 사진 각도·구도 안내: {ev!.instruction}
              </p>
              {ev!.subInstruction && (
                <p className="pl-5 text-muted-foreground">{ev!.subInstruction}</p>
              )}
              <div className="flex gap-2 pt-0.5 pl-5">
                <button
                  type="button"
                  onClick={() => openGuidedCamera(slot.key)}
                  className="font-semibold text-foreground underline"
                >
                  가이드 카메라로 다시 찍기
                </button>
                <span className="text-subtle-foreground">·</span>
                <button
                  type="button"
                  onClick={() => triggerFilePicker(slot.key)}
                  className="text-muted-foreground underline"
                >
                  앨범에서 다시 고르기
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* 모든 필수 슬롯이 각도까지 완벽할 때 확인 배지 */}
      {hasRequiredPhotos && activeWarnings.length === 0 && Object.keys(evaluations).length > 0 && (
        <p className="flex items-center gap-1.5 px-1 type-caption font-medium text-[#4D7A17]">
          <CheckCircle2 className="size-4 shrink-0" />
          얼굴 위치와 촬영 각도가 모두 알맞게 확인됐어요!
        </p>
      )}

      {/* 저해상도 경고 및 기타 안내 */}
      {Object.values(photos).some((p) => p?.lowResolution) && (
        <p className="type-caption text-caution">
          일부 사진의 해상도가 권장 규격(짧은 변 720px 이상)보다 낮아 3D 피부 표현이 흐릿할 수 있어요.
        </p>
      )}
      {hasPartialSide && (
        <p className="type-caption text-muted-foreground">
          좌측 30°와 우측 30° 사진을 모두 채워 주세요. 정면만 쓰려면 &lsquo;간편 1장 촬영&rsquo;을 눌러 주세요.
        </p>
      )}
      {error && (
        <p role="alert" className="type-caption text-destructive">
          {error}
        </p>
      )}

      {/* 백엔드 POST /api/face-scans/consent 필수 동의 체크박스 */}
      <label className="flex cursor-pointer items-start gap-2.5 rounded-[16px] bg-[#F4F5F4] px-3.5 py-3">
        <input
          type="checkbox"
          checked={consented}
          onChange={(e) => setConsented(e.target.checked)}
          className="mt-0.5 size-4 shrink-0 accent-[#8FB855]"
        />
        <span className="flex flex-col gap-0.5 type-caption">
          <span className="font-semibold text-foreground">
            [필수] AI 피부 광학 분석 및 3D 얼굴 생성에 동의해요
          </span>
          <span className="text-muted-foreground">
            촬영한 사진 원본은 서버에 저장하지 않으며, 생성된 3D 모델은 회원 탈퇴 시 즉시 삭제돼요.
          </span>
        </span>
      </label>

      {/* 하단 CTA */}
      <div className="flex flex-col gap-2 pt-1">
        <button
          type="button"
          disabled={!canSubmit || busySlot !== null}
          onClick={onConfirm}
          className={cn(
            "flex h-[50px] w-full items-center justify-center rounded-full type-body font-semibold transition-opacity",
            canSubmit && busySlot === null
              ? "bg-brand text-foreground pressable"
              : "cursor-not-allowed bg-[#EAECEA] text-subtle-foreground",
          )}
        >
          {qualityFeedback?.retakeRecommended ? "다시 촬영한 사진으로 분석하기" : "이 사진으로 3D 분석 시작하기"}
        </button>

        {onSkip && (
          <button
            type="button"
            onClick={onSkip}
            className="flex h-[46px] w-full items-center justify-center rounded-full bg-[#F4F5F4] type-body text-muted-foreground pressable"
          >
            건너뛰고 글로 상담하기
          </button>
        )}
      </div>

      {/* 실시간 인앱 가이드 카메라 모달 */}
      <GuidedCameraModal
        open={cameraOpen}
        mode={mode}
        initialSlot={cameraTargetSlot}
        existingPhotos={photos}
        onCapturePhoto={(slot, captured, poseEval) => {
          onChange({ ...photos, [slot]: captured });
          if (poseEval) {
            setEvaluations((prev) => ({ ...prev, [slot]: poseEval }));
          }
        }}
        onRequestFilePick={(slot) => triggerFilePicker(slot)}
        onClose={() => setCameraOpen(false)}
      />
    </section>
  );
}

function PhotoSlotCard({
  slotKey,
  label,
  guide,
  photo,
  evaluation,
  busy,
  compact,
  setInputRef,
  onOpenCamera,
  onPickFile,
  onRemove,
}: {
  slotKey: PhotoSlotKey;
  label: string;
  guide: string;
  photo?: ResizedPhoto;
  evaluation?: FacePoseEvaluation;
  busy: boolean;
  compact: boolean;
  setInputRef: (el: HTMLInputElement | null) => void;
  onOpenCamera: () => void;
  onPickFile: (file?: File) => void;
  onRemove: () => void;
}) {
  const localInputRef = useRef<HTMLInputElement | null>(null);
  const hasWarn = evaluation && evaluation.status !== "ready";

  return (
    <div className="flex flex-col gap-1.5">
      <input
        ref={(el) => {
          localInputRef.current = el;
          setInputRef(el);
        }}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          onPickFile(file);
        }}
      />
      <div
        className={cn(
          "relative flex flex-col items-center justify-center overflow-hidden rounded-[18px]",
          compact ? "aspect-[3/4]" : "h-[210px]",
          photo
            ? hasWarn
              ? "ring-2 ring-[#F5B041]"
              : "bg-[#F4F5F4]"
            : "bg-[#F4F5F4]",
        )}
      >
        {photo ? (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={photo.dataUrl} alt={`${label} 미리보기`} className="size-full object-cover" />
            <span
              aria-hidden
              className={cn(
                "absolute top-2 right-2 flex size-5 items-center justify-center rounded-full shadow-xs",
                hasWarn ? "bg-[#FFE082] text-[#5C3D00]" : "bg-brand text-foreground",
              )}
            >
              {hasWarn ? (
                <AlertTriangle className="size-3" />
              ) : (
                <Check className="size-3 stroke-[2.5]" />
              )}
            </span>
            <div className="absolute inset-x-1.5 bottom-1.5 flex items-center justify-between gap-1">
              <button
                type="button"
                onClick={onOpenCamera}
                className="rounded-full bg-surface/90 px-2 py-0.5 text-[11px] font-medium text-foreground backdrop-blur-xs"
              >
                재촬영
              </button>
              <button
                type="button"
                aria-label={`${label} 사진 삭제`}
                onClick={onRemove}
                className="flex size-6 items-center justify-center rounded-full bg-surface/90 text-muted-foreground backdrop-blur-xs"
              >
                <Trash2 className="size-3.5" />
              </button>
            </div>
          </>
        ) : (
          <div className="flex size-full flex-col items-center justify-between p-2.5 text-center">
            {/* 슬롯별 각도 미니 실루엣 일러스트 */}
            <button
              type="button"
              disabled={busy}
              onClick={onOpenCamera}
              className="flex flex-1 flex-col items-center justify-center gap-1.5 pressable"
            >
              <AngleSilhouetteIcon slot={slotKey} />
              <span className="type-caption font-semibold text-foreground">{label}</span>
              {!compact && <span className="type-caption text-muted-foreground">{guide}</span>}
            </button>

            {/* 하단 앨범에서 고르기 보조 버튼 */}
            <button
              type="button"
              disabled={busy}
              onClick={() => localInputRef.current?.click()}
              className="inline-flex items-center gap-1 rounded-full bg-surface px-2.5 py-1 text-[11px] font-medium text-muted-foreground shadow-[0_1px_2px_rgba(0,0,0,0.04)] pressable"
            >
              <ImagePlus className="size-3" />
              앨범
            </button>
          </div>
        )}

        {busy && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-surface/80">
            <span className="size-5 animate-spin rounded-full border-2 border-brand-strong border-t-transparent" />
            <span className="text-[10px] text-muted-foreground">각도 확인 중</span>
          </div>
        )}
      </div>
      {compact && <span className="text-center type-caption text-muted-foreground">{label}</span>}
    </div>
  );
}

/** 슬롯 안에 정면 / 좌측 30° / 우측 30° 고개 방향을 직관적으로 보여 주는 미니 얼굴 아이콘 */
function AngleSilhouetteIcon({ slot }: { slot: PhotoSlotKey }) {
  const noseX = slot === "front" ? 20 : slot === "left" ? 24.5 : 15.5;
  return (
    <svg viewBox="0 0 40 40" className="size-10" aria-hidden>
      <circle cx="20" cy="20" r="19" fill="#D9F0B8" fillOpacity="0.65" />
      <ellipse cx="20" cy="20" rx="9.5" ry="12.5" fill="#FEFEFE" stroke="#7EA444" strokeWidth="1.5" />
      {/* 눈 수평선 */}
      <line x1="12" y1="18" x2="28" y2="18" stroke="#7EA444" strokeOpacity="0.45" strokeWidth="1" strokeDasharray="2 2" />
      {/* 코 중심선 (정면은 직선, 좌/우는 30° 곡선) */}
      {slot === "front" ? (
        <line x1="20" y1="9" x2="20" y2="31" stroke="#7EA444" strokeWidth="1.3" strokeDasharray="2 2" />
      ) : (
        <path
          d={slot === "left" ? "M 20 8 Q 27 20 20 32" : "M 20 8 Q 13 20 20 32"}
          fill="none"
          stroke="#7EA444"
          strokeWidth="1.4"
        />
      )}
      <circle cx={noseX} cy="20.5" r="1.8" fill="#5D8226" />
    </svg>
  );
}
