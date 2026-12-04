"use client";

import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import dynamic from "next/dynamic";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { RequireLogin } from "@/components/app/require-login";
import {
  IngredientProfileDetailCard,
  ModelANoticesFooter,
  RevisitSummaryCard,
  Skin3dRegionsCard,
} from "@/components/consult/model-a-report-sections";
import { PhotoCaptureStep } from "@/components/consult/photo-capture-step";
import {
  buildOrderedPhotos,
  type PhotoSlotKey,
  type ResizedPhoto,
} from "@/lib/image-resize";
import {
  type CaptureQuality,
  MODEL_A_STAGES,
  type ModelAAnalysisResult,
  STAGE_STATUS_KO,
  streamFaceScanAnalysis,
  useFaceScan,
  useLatestFaceScan,
} from "@/lib/model-a";

const Bust3dViewer = dynamic(
  () => import("@/components/consult/bust-3d-viewer").then((m) => m.Bust3dViewer),
  { ssr: false },
);

const DEFAULT_NOTICE =
  "이 안내는 피부 상태 관찰과 일상 관리 참고용이며, 의학적 판단이나 개선 보장이 아니에요.";

/**
 * Figma "2-3 내 3D 얼굴 / 내 얼굴 기록 3D" + 백엔드 /api/face-scans 단독 연동 뷰
 * - GET /api/face-scans/latest (또는 특정 scanId) 조회
 * - 새로 촬영하기 -> POST /api/face-scans/consent -> POST /api/face-scans (SSE)
 */
export function FaceScanHubView({ scanId }: { scanId?: number }) {
  return (
    <RequireLogin message="내 3D 얼굴 기록을 보려면 로그인이 필요해요.">
      {() => <FaceScanContent scanId={scanId} />}
    </RequireLogin>
  );
}

function FaceScanContent({ scanId }: { scanId?: number }) {
  const queryClient = useQueryClient();
  const latestQuery = useLatestFaceScan(scanId == null);
  const byIdQuery = useFaceScan(scanId ?? null);
  const activeQuery = scanId != null ? byIdQuery : latestQuery;

  const [capturing, setCapturing] = useState(false);
  const [photos, setPhotos] = useState<Partial<Record<PhotoSlotKey, ResizedPhoto>>>({});
  const [retakeFeedback, setRetakeFeedback] = useState<CaptureQuality | null>(null);

  const [streaming, setStreaming] = useState(false);
  const [statusKo, setStatusKo] = useState(STAGE_STATUS_KO.vision_qc);
  const [stepIndex, setStepIndex] = useState(1);
  const [totalSteps, setTotalSteps] = useState<number>(MODEL_A_STAGES.length);
  const [streamResult, setStreamResult] = useState<ModelAAnalysisResult | null>(null);
  const [streamError, setStreamError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  function startScan() {
    const ordered = buildOrderedPhotos(photos);
    if (ordered.length === 0) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setCapturing(false);
    setStreaming(true);
    setStreamError(null);
    setStreamResult(null);
    setRetakeFeedback(null);
    setStepIndex(1);
    setTotalSteps(MODEL_A_STAGES.length);
    setStatusKo(STAGE_STATUS_KO.vision_qc);

    void streamFaceScanAnalysis(
      {
        photos: ordered,
        photoMode: ordered.length >= 3 ? "3-view" : "1-view",
      },
      {
        onStage: ({ statusKo: msg, stepIndex: idx, totalSteps: total }) => {
          setStatusKo(msg);
          setStepIndex(idx);
          setTotalSteps(total);
        },
        onVisionReady: (cq) => {
          if (cq.retakeRecommended) setRetakeFeedback(cq);
        },
        onReportReady: (partial) => {
          setStreamResult(partial);
        },
        onGlbReady: (_sc, _entry, bust3d) => {
          setStreamResult((prev) => ({
            ...prev,
            bust3d,
          }));
        },
        onFinal: (finalRes) => {
          setStreaming(false);
          setStreamResult(finalRes);
          void queryClient.invalidateQueries({ queryKey: ["face-scan"] });
        },
        onError: (msg) => {
          setStreaming(false);
          setStreamError(msg);
        },
      },
      controller.signal,
    );
  }

  // 1. 사진 촬영 모드
  if (capturing) {
    return (
      <main className="flex flex-1 flex-col gap-4 px-4 pt-5 pb-10">
        <PhotoCaptureStep
          photos={photos}
          onChange={setPhotos}
          qualityFeedback={retakeFeedback}
          onConfirm={startScan}
        />
        <button
          type="button"
          onClick={() => setCapturing(false)}
          className="py-2 text-center type-caption text-muted-foreground underline"
        >
          취소하고 돌아가기
        </button>
      </main>
    );
  }

  // 2. 실시간 SSE 스캔 진행 중 또는 방금 완료된 결과 표시
  if (streaming || streamResult || streamError) {
    const progressPercent = Math.min(
      100,
      Math.max(12, Math.round((stepIndex / Math.max(1, totalSteps)) * 100)),
    );

    if (streamError) {
      return (
        <main className="flex flex-1 flex-col items-start gap-4 px-4 py-8">
          <p role="alert" className="type-body text-destructive">{streamError}</p>
          <div className="grid w-full grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => {
                setStreamError(null);
                setCapturing(true);
              }}
              className="flex h-[48px] items-center justify-center rounded-full bg-[#F4F5F4] type-body font-semibold"
            >
              사진 다시 고르기
            </button>
            <button
              type="button"
              onClick={startScan}
              className="flex h-[48px] items-center justify-center rounded-full bg-brand type-body font-semibold"
            >
              다시 시도하기
            </button>
          </div>
        </main>
      );
    }

    // 아직 report 이벤트 도착 전 (약 15~16초): Figma "(사진분석)" 화면
    if (streaming && !streamResult) {
      return (
        <main className="flex flex-1 flex-col items-center justify-center gap-3 px-4 py-16 text-center">
          <Image
            src="/images/consult-character.png"
            alt=""
            width={122}
            height={130}
            className="animate-pulse"
          />
          <h2 className="mt-2 type-section">피부 상태를 분석하고 있어요</h2>
          <p className="type-body text-muted-foreground">{statusKo}</p>
          <div className="mt-5 h-1.5 w-[240px] overflow-hidden rounded-full bg-[#E8EAE8]">
            <div
              className="h-full rounded-full bg-brand transition-all duration-300"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        </main>
      );
    }

    return (
      <main className="flex flex-1 flex-col gap-4 px-4 pt-5 pb-12">
        {streaming && (
          <section className="flex flex-col gap-2 rounded-[18px] bg-[#F4F5F4] px-4 py-3.5">
            <div className="flex items-center justify-between gap-2">
              <p className="type-caption font-semibold">{statusKo}</p>
              <span className="shrink-0 type-caption text-muted-foreground">
                {stepIndex}/{totalSteps}
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface">
              <div
                className="h-full rounded-full bg-brand transition-all duration-300"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </section>
        )}

        {retakeFeedback?.retakeRecommended && (
          <section
            role="alert"
            className="flex flex-col gap-2 rounded-[20px] bg-[#FFF5F5] px-5 py-4"
          >
            <p className="flex items-center gap-1.5 type-body-strong text-caution">
              <AlertTriangle className="size-4 shrink-0" />
              사진 재촬영이 권장돼요
            </p>
            {retakeFeedback.issues.length > 0 && (
              <ul className="list-disc pl-4 type-caption">
                {retakeFeedback.issues.map((issue, idx) => (
                  <li key={idx}>{issue}</li>
                ))}
              </ul>
            )}
            <button
              type="button"
              onClick={() => {
                abortRef.current?.abort();
                setStreaming(false);
                setCapturing(true);
              }}
              className="mt-1 flex h-[44px] w-full items-center justify-center rounded-full bg-surface type-body font-semibold shadow-xs"
            >
              다시 촬영하기
            </button>
          </section>
        )}

        {streamResult && (
          <ScanResultDetail
            result={streamResult}
            isStreaming={streaming}
            onNewScan={() => setCapturing(true)}
          />
        )}
      </main>
    );
  }

  if (activeQuery.isPending) {
    return <p className="px-4 py-8 type-body text-muted-foreground">불러오는 중…</p>;
  }
  if (activeQuery.isError) {
    return <p className="px-4 py-8 type-body text-destructive">{activeQuery.error.message}</p>;
  }

  const saved = activeQuery.data;

  // 3. 저장된 스캔이 없는 초기 상태 — Figma "2-3 내얼굴 / 2-3 내 얼굴기록 (처음)" 재현
  if (!saved) {
    return (
      <main className="flex flex-1 flex-col gap-4 px-4 pt-6 pb-10">
        <section className="flex flex-col gap-3.5 rounded-[24px] bg-[#F4F5F4] p-4">
          <div className="flex h-[240px] flex-col items-center justify-center rounded-[18px] bg-[#EAECEA]">
            <Image src="/images/consult-face.png" alt="" width={96} height={105} className="opacity-85" />
          </div>
          <p className="px-1 type-caption text-muted-foreground">
            아직 저장된 3D 얼굴 기록이 없어요.
          </p>
          <button
            type="button"
            onClick={() => setCapturing(true)}
            className="flex h-[50px] w-full items-center justify-center rounded-full bg-brand type-body font-semibold text-foreground pressable"
          >
            새로 촬영하기
          </button>
        </section>

        <Link
          href="/consult"
          className="flex items-center justify-between rounded-[18px] bg-[#F4F5F4] px-5 py-4 type-body-strong"
        >
          <span>AI 비서와 피부 상담하기</span>
          <span aria-hidden className="text-muted-foreground">›</span>
        </Link>
      </main>
    );
  }

  // 4. 저장된 스캔 기록 표시
  return (
    <main className="flex flex-1 flex-col gap-4 px-4 pt-5 pb-12">
      <ScanResultDetail result={saved} isStreaming={false} onNewScan={() => setCapturing(true)} />
    </main>
  );
}

function ScanResultDetail({
  result,
  isStreaming,
  onNewScan,
}: {
  result: ModelAAnalysisResult;
  isStreaming: boolean;
  onNewScan: () => void;
}) {
  const csr = result.causeSolutionReport;
  const dateLabel = result.createdAt
    ? new Date(result.createdAt).toLocaleDateString("sv-SE")
    : undefined;

  return (
    <>
      {csr?.referToClinician && (
        <section role="alert" className="rounded-[20px] bg-brand px-5 py-4 type-body-strong">
          {csr.referralNotice ??
            "일부 항목은 전문가 확인이 권장돼요. 가까운 의무대나 의료기관에 상담해 주세요."}
        </section>
      )}

      {(result.bust3d || isStreaming) && result.bust3d?.status !== "unavailable" ? (
        <Bust3dViewer bust3d={result.bust3d} isStreaming={isStreaming} dateLabel={dateLabel} />
      ) : (
        result.bust3d?.status === "unavailable" && (
          <section className="rounded-[22px] bg-[#F4F5F4] px-5 py-4 type-caption text-muted-foreground">
            이번 스캔은 3D 두상 생성이 제외되어 피부 분석 리포트만 제공돼요.
          </section>
        )
      )}

      <div className="grid grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={onNewScan}
          className="flex h-[48px] items-center justify-center rounded-full bg-brand type-body font-semibold text-foreground pressable"
        >
          새로 촬영하기
        </button>
        <Link
          href={result.consultationId ? `/consult/${result.consultationId}` : "/consult"}
          className="flex h-[48px] items-center justify-center rounded-full bg-[#F4F5F4] type-body font-semibold text-foreground pressable"
        >
          {result.consultationId ? "연결된 상담 보기" : "이 기록으로 상담하기"}
        </Link>
      </div>

      <RevisitSummaryCard revisit={result.revisitSummary} />

      {csr && csr.pairs.length > 0 && (
        <section className="flex flex-col gap-3 rounded-[22px] bg-[#F4F5F4] p-4">
          <h2 className="px-1 type-body-strong">원인 · 관리 솔루션</h2>
          {csr.pairs.map((p, idx) => (
            <div key={idx} className="flex flex-col gap-1.5 rounded-[16px] bg-surface px-4 py-3.5">
              {p.cause && <p className="type-caption text-muted-foreground">원인: {p.cause}</p>}
              {p.solution && <p className="type-body">{p.solution}</p>}
            </div>
          ))}
        </section>
      )}

      <Skin3dRegionsCard skin3d={result.skin3dPayload} />

      <IngredientProfileDetailCard profile={result.ingredientProfile} />

      <ModelANoticesFooter
        reportNotice={csr?.notice}
        simulationNotice={result.skin3dPayload?.simulationNotice}
        defaultNotice={DEFAULT_NOTICE}
      />
    </>
  );
}
