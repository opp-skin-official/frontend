"use client";

import { AlertTriangle, Play, RotateCcw, SlidersHorizontal, Upload } from "lucide-react";
import dynamic from "next/dynamic";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import {
  IngredientProfileDetailCard,
  ModelANoticesFooter,
  RevisitSummaryCard,
  Skin3dRegionsCard,
} from "@/components/consult/model-a-report-sections";
import { PhotoCaptureStep } from "@/components/consult/photo-capture-step";
import { Button } from "@/components/ui/button";
import {
  buildOrderedImagesBase64,
  type PhotoSlotKey,
  type ResizedPhoto,
} from "@/lib/image-resize";
import {
  BUST_SCENARIOS,
  type Bust3dPayload,
  type BustScenarioKey,
  type CaptureQuality,
  MODEL_A_STAGES,
  type ModelAAnalysisResult,
  STAGE_STATUS_KO,
} from "@/lib/model-a";
import { cn } from "@/lib/utils";
import { generateSampleBustGlbUrl } from "./sample-bust-glb";

const Bust3dViewer = dynamic(
  () => import("@/components/consult/bust-3d-viewer").then((m) => m.Bust3dViewer),
  { ssr: false },
);

const DEFAULT_NOTICE =
  "이 안내는 피부 상태 관찰과 일상 관리 참고용이며, 의학적 판단이나 개선 보장이 아니에요.";

const LOCAL_REAL_SAMPLE_GLB = "/samples/07_stream_photo_glb_current.glb";

const MOCK_REPORT_BASE: Omit<ModelAAnalysisResult, "bust3d"> = {
  requestId: "req-preview-v530",
  consultationId: 999,
  causeSolutionReport: {
    summary:
      "양측 볼과 턱선 주변에 면도·마스크 마찰로 인한 장벽 약화와 국소 붉은기가 관찰되며, T존 피지 분비가 동반된 복합 상태예요.",
    pairs: [
      {
        regions: ["CHEEK_LEFT", "CHEEK_RIGHT", "CHIN"],
        cause: "면도 직후 미세 자극과 턱끈·야외 활동 마찰이 겹치며 피부 장벽이 예민해졌어요.",
        solution: "세안 직후 판테놀·세라마이드 보습제를 2겹 레이어링하고 면도 전 온수 불리기를 1분 이상 해주세요.",
      },
      {
        regions: ["FOREHEAD", "NOSE"],
        cause: "유분 분비 대비 수분 부족으로 모공 주변 각질 정체가 나타나고 있어요.",
        solution: "저녁 세안 시 약산성 클렌저로 T존만 20초 더 롤링해 노폐물을 부드럽게 비워 주세요.",
      },
    ],
    referToClinician: false,
    referralNotice:
      "열감이나 진물이 동반되면 일상 케어를 멈추고 가까운 의무대나 피부과 진료를 권장해요.",
    notice:
      "본 리포트는 AI 광학 추론 기반의 생활 피부 관리 가이드이며 의학적 진단·처방을 대신하지 않습니다.",
  },
  ingredientProfile: {
    recommended: [
      { key: "panthenol", labelKo: "판테놀" },
      { key: "madecassoside", labelKo: "마데카소사이드" },
      { key: "ceramide_np", labelKo: "세라마이드 NP" },
      { key: "niacinamide", labelKo: "나이아신아마이드" },
    ],
    caution: [
      { key: "high_aha", labelKo: "고농도 AHA" },
      { key: "menthol", labelKo: "멘톨·변성알코올" },
    ],
    regionalSplit: {
      FOREHEAD: ["나이아신아마이드", "징크 PCA"],
      CHEEK_LEFT: ["판테놀", "세라마이드 NP"],
      CHEEK_RIGHT: ["판테놀", "마데카소사이드"],
      CHIN: ["마데카소사이드", "알란토인"],
    },
    conflictAlerts: [
      {
        ingredients: ["고농도 각질제거 산(AHA/BHA)", "레티놀"],
        message: "면도 자극 부위에 동시에 바르면 홍반과 따가움이 심해질 수 있으니 저녁에도 병용을 피해 주세요.",
      },
    ],
  },
  skin3dPayload: {
    regions: {
      FOREHEAD: { region: "FOREHEAD", score: 78, summary: "유분 약간 높음 · 모공 결 관찰", concerns: ["피지", "모공"] },
      CHEEK_LEFT: { region: "CHEEK_LEFT", score: 64, summary: "장벽 건조 및 국소 붉은기", concerns: ["홍조", "건조"] },
      CHEEK_RIGHT: { region: "CHEEK_RIGHT", score: 66, summary: "미세 트러블 및 수분 부족", concerns: ["트러블", "수분"] },
      NOSE: { region: "NOSE", score: 74, summary: "피지 산화 및 블랙헤드 경향", concerns: ["피지"] },
      CHIN: { region: "CHIN", score: 61, summary: "면도 후 모낭 주변 자극 집중", concerns: ["면도 자극", "요철"] },
      EYE_AREA: { region: "EYE_AREA", score: 86, summary: "전반적으로 양호 · 얇은 피부 보습 권장", concerns: [] },
    },
    timelineSimulation: [
      { scenario: "managed_day_7", day: 7, label: "관리 7일 후", summary: "양볼·턱선 붉은기와 면도 후 따가움이 먼저 진정되는 단계" },
      { scenario: "managed_day_14", day: 14, label: "관리 14일 후", summary: "수분 장벽 회복으로 피부 결과 좁쌀 요철이 완만해지는 단계" },
      { scenario: "unmanaged_day_7", day: 7, label: "비관리 7일 후", summary: "마찰·건조가 누적되어 볼과 턱 주변 붉은 트러블이 늘어날 수 있음" },
    ],
    actualDelta: "지난 측정 대비 왼쪽 볼 수분도 +6점 개선",
    simulationNotice:
      "3D 경과 시뮬레이션은 권장 루틴 실천 여부에 따른 예측 참고 이미지이며 개인 피부 반응에 따라 실제 결과는 달라질 수 있습니다.",
  },
  revisitSummary: {
    summary: "2주 전 상담보다 이마 번들거림이 줄고 왼쪽 볼 수분감이 좋아졌어요.",
    improved: ["이마 유수분 밸런스", "왼쪽 볼 당김 완화"],
    worsened: ["면도 직후 턱선 붉은기"],
    unchanged: ["코 주변 모공 피지"],
  },
};

export function ModelAPreviewView() {
  const [tab, setTab] = useState<"flow" | "instant">("instant");
  const [devPanelOpen, setDevPanelOpen] = useState(false);
  const [photos, setPhotos] = useState<Partial<Record<PhotoSlotKey, ResizedPhoto>>>({});
  const [simulateRetakeGate, setSimulateRetakeGate] = useState(false);
  const [simulateWarnBanner, setSimulateWarnBanner] = useState(false);
  const [simulateUnavailable, setSimulateUnavailable] = useState(false);
  const [simulateReferral, setSimulateReferral] = useState(false);

  // 브라우저에서 생성한 샘플 4시나리오 GLB URL (로컬에 실제 샘플 GLB가 있으면 우선 사용)
  const [sampleUrls, setSampleUrls] = useState<Partial<Record<BustScenarioKey, string>>>({});
  const [usingRealSample, setUsingRealSample] = useState(false);
  const [customGlbUrl, setCustomGlbUrl] = useState<string | null>(null);
  const customGlbInputRef = useRef<HTMLInputElement>(null);

  // SSE 스트리밍 시뮬레이터 상태
  const [simRunning, setSimRunning] = useState(false);
  const [simFinished, setSimFinished] = useState(false);
  const [simStatusKo, setSimStatusKo] = useState(STAGE_STATUS_KO.vision_qc);
  const [simStep, setSimStep] = useState(1);
  const [simCaptureQuality, setSimCaptureQuality] = useState<CaptureQuality | null>(null);
  const [simResult, setSimResult] = useState<ModelAAnalysisResult | null>(null);
  const timersRef = useRef<number[]>([]);

  // 실제 샘플 GLB(/samples/07_stream_photo_glb_current.glb) 확인 후 없으면 절차적 샘플 생성
  useEffect(() => {
    let cancelled = false;
    const createdUrls: string[] = [];

    void (async () => {
      try {
        const res = await fetch(LOCAL_REAL_SAMPLE_GLB, { method: "HEAD" });
        if (res.ok) {
          if (!cancelled) {
            setUsingRealSample(true);
            setSampleUrls({
              current: LOCAL_REAL_SAMPLE_GLB,
              managed_day_7: LOCAL_REAL_SAMPLE_GLB,
              managed_day_14: LOCAL_REAL_SAMPLE_GLB,
              unmanaged_day_7: LOCAL_REAL_SAMPLE_GLB,
            });
          }
          return;
        }
      } catch {
        // 정적 샘플 없을 시 아래 절차적 생성으로 폴백
      }

      const entries: Partial<Record<BustScenarioKey, string>> = {};
      for (const sc of BUST_SCENARIOS) {
        const url = await generateSampleBustGlbUrl(sc);
        createdUrls.push(url);
        entries[sc] = url;
      }
      if (!cancelled) setSampleUrls(entries);
    })();

    return () => {
      cancelled = true;
      createdUrls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, []);

  useEffect(() => {
    return () => {
      timersRef.current.forEach((id) => window.clearTimeout(id));
      if (customGlbUrl) URL.revokeObjectURL(customGlbUrl);
    };
  }, [customGlbUrl]);

  function clearSimTimers() {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
  }

  function startSseSimulation() {
    clearSimTimers();
    setSimRunning(true);
    setSimFinished(false);
    setSimCaptureQuality(null);
    setSimResult(null);
    setSimStep(1);
    setSimStatusKo(STAGE_STATUS_KO.vision_qc);

    const schedule = (ms: number, fn: () => void) => {
      const id = window.setTimeout(fn, ms);
      timersRef.current.push(id);
    };

    // 1. vision_ready (600ms)
    schedule(600, () => {
      if (simulateRetakeGate) {
        setSimCaptureQuality({
          retakeRecommended: true,
          issues: [
            "역광으로 인해 오른쪽 볼 피부 톤 측정 정확도가 낮아요.",
            "초점이 약간 흔들렸어요. 정면을 바라보고 다시 찍어 주세요.",
          ],
        });
      }
      setSimStep(2);
      setSimStatusKo(STAGE_STATUS_KO.sub_agents);
    });

    // 2. report_slm (1300ms)
    schedule(1300, () => {
      setSimStep(3);
      setSimStatusKo(STAGE_STATUS_KO.report_slm);
    });

    // 3. report_ready (2000ms) — 3D GLB 완성 전 리포트 먼저 즉시 렌더링!
    schedule(2000, () => {
      setSimStep(4);
      setSimStatusKo(STAGE_STATUS_KO.bust_3d_fit);
      setSimResult({
        ...MOCK_REPORT_BASE,
        causeSolutionReport: {
          ...MOCK_REPORT_BASE.causeSolutionReport!,
          referToClinician: simulateReferral,
        },
      });
    });

    // 4. bust_3d_texture (2800ms)
    schedule(2800, () => {
      setSimStep(5);
      setSimStatusKo(STAGE_STATUS_KO.bust_3d_texture);
    });

    // 5. glb_ready #1 — 명세서 6.2 테스트: managed_day_7이 current보다 먼저 도착! (3500ms)
    schedule(3500, () => {
      setSimStep(6);
      setSimStatusKo(STAGE_STATUS_KO.bust_3d_bake);
      if (simulateUnavailable) return;
      setSimResult((prev) => ({
        ...prev,
        bust3d: {
          status: "partial",
          mode: Object.keys(photos).length >= 3 ? "3-view" : "3-view",
          qualityGate: simulateWarnBanner
            ? { status: "warn", warnings: ["측면 사진 각도가 20° 내외여서 귀 앞쪽 텍스처는 정면 기준으로 보정되었어요."] }
            : { status: "ok", warnings: [] },
          glbs: {
            managed_day_7: { scenario: "managed_day_7", url: customGlbUrl ?? sampleUrls.managed_day_7 },
          },
        },
      }));
    });

    // 6. glb_ready #2 — current 도착 즉시 기본 선택 탭으로 자동 전환! (4400ms)
    schedule(4400, () => {
      if (simulateUnavailable) return;
      setSimResult((prev) => ({
        ...prev,
        bust3d: {
          ...prev?.bust3d,
          status: "partial",
          glbs: {
            ...prev?.bust3d?.glbs,
            current: { scenario: "current", url: customGlbUrl ?? sampleUrls.current },
            managed_day_14: { scenario: "managed_day_14", url: customGlbUrl ?? sampleUrls.managed_day_14 },
          },
        },
      }));
    });

    // 7. glb_ready #3 & final (5200ms)
    schedule(5200, () => {
      setSimRunning(false);
      setSimFinished(true);
      setSimResult((prev) => ({
        ...prev,
        bust3d: simulateUnavailable
          ? { status: "unavailable", glbs: {} }
          : {
              ...prev?.bust3d,
              status: "ready",
              glbs: {
                current: { scenario: "current", url: customGlbUrl ?? sampleUrls.current },
                managed_day_7: { scenario: "managed_day_7", url: customGlbUrl ?? sampleUrls.managed_day_7 },
                managed_day_14: { scenario: "managed_day_14", url: customGlbUrl ?? sampleUrls.managed_day_14 },
                unmanaged_day_7: { scenario: "unmanaged_day_7", url: customGlbUrl ?? sampleUrls.unmanaged_day_7 },
              },
            },
      }));
    });
  }

  function handleCustomGlbUpload(file?: File) {
    if (!file) return;
    if (customGlbUrl) URL.revokeObjectURL(customGlbUrl);
    const nextUrl = URL.createObjectURL(file);
    setCustomGlbUrl(nextUrl);
    // 사진 촬영 · 분석 흐름 탭에서 이미 재생 완료된 상태여도 즉시 새 .glb로 교체 반영
    setSimResult((prev) =>
      prev?.bust3d
        ? {
            ...prev,
            bust3d: {
              ...prev.bust3d,
              glbs: {
                current: { scenario: "current", url: nextUrl },
                managed_day_7: { scenario: "managed_day_7", url: nextUrl },
                managed_day_14: { scenario: "managed_day_14", url: nextUrl },
                unmanaged_day_7: { scenario: "unmanaged_day_7", url: nextUrl },
              },
            },
          }
        : prev,
    );
  }

  const instantBust3d: Bust3dPayload = simulateUnavailable
    ? { status: "unavailable", glbs: {} }
    : {
        status: "ready",
        mode: "3-view",
        qualityGate: simulateWarnBanner
          ? {
              status: "warn",
              warnings: ["측면 조명이 다소 어두워 볼 외곽 음영이 보정되어 표시됩니다."],
            }
          : { status: "ok", warnings: [] },
        glbs: {
          current: { scenario: "current", url: customGlbUrl ?? sampleUrls.current },
          managed_day_7: { scenario: "managed_day_7", url: customGlbUrl ?? sampleUrls.managed_day_7 },
          managed_day_14: { scenario: "managed_day_14", url: customGlbUrl ?? sampleUrls.managed_day_14 },
          unmanaged_day_7: { scenario: "unmanaged_day_7", url: customGlbUrl ?? sampleUrls.unmanaged_day_7 },
        },
      };

  const orderedImages = buildOrderedImagesBase64(photos);

  return (
    <main className="flex flex-1 flex-col gap-4 px-4 pt-4 pb-12">
      {/* 미니멀 Figma 스타일 상단 모드 스위처 + 접이식 개발자 옵션 */}
      <section className="flex flex-col gap-2.5">
        <div className="flex items-center gap-2">
          <div className="grid flex-1 grid-cols-2 gap-1 rounded-full bg-[#F4F5F4] p-1">
            <button
              type="button"
              onClick={() => setTab("instant")}
              className={cn(
                "h-9 rounded-full type-caption transition-colors",
                tab === "instant" ? "bg-brand font-semibold text-foreground" : "text-muted-foreground",
              )}
            >
              내 3D 얼굴 · 리포트
            </button>
            <button
              type="button"
              onClick={() => setTab("flow")}
              className={cn(
                "h-9 rounded-full type-caption transition-colors",
                tab === "flow" ? "bg-brand font-semibold text-foreground" : "text-muted-foreground",
              )}
            >
              사진 촬영 · 분석 흐름
            </button>
          </div>
          <button
            type="button"
            onClick={() => setDevPanelOpen((v) => !v)}
            aria-expanded={devPanelOpen}
            aria-label="프리뷰 테스트 옵션 열기"
            className={cn(
              "flex size-10 shrink-0 items-center justify-center rounded-full transition-colors pressable",
              devPanelOpen ? "bg-brand text-foreground" : "bg-[#F4F5F4] text-muted-foreground",
            )}
          >
            <SlidersHorizontal className="size-4" />
          </button>
        </div>

        {devPanelOpen && (
          <div className="flex flex-col gap-2.5 rounded-[18px] bg-[#F4F5F4] p-3.5">
            <div className="flex flex-wrap gap-1.5">
              <TogglePill
                active={simulateWarnBanner}
                onClick={() => setSimulateWarnBanner((v) => !v)}
                label="3D 품질 경고(warn)"
              />
              <TogglePill
                active={simulateUnavailable}
                onClick={() => setSimulateUnavailable((v) => !v)}
                label="3D 미제공(폴백)"
              />
              <TogglePill
                active={simulateReferral}
                onClick={() => setSimulateReferral((v) => !v)}
                label="의료진 상담 권고"
              />
              {tab === "flow" && (
                <TogglePill
                  active={simulateRetakeGate}
                  onClick={() => setSimulateRetakeGate((v) => !v)}
                  label="재촬영 권고(retake)"
                />
              )}
            </div>

            <div className="flex items-center justify-between gap-2 rounded-full bg-surface px-3.5 py-2">
              <input
                ref={customGlbInputRef}
                type="file"
                accept=".glb,model/gltf-binary"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  handleCustomGlbUpload(file);
                }}
              />
              <span className="truncate type-caption text-muted-foreground">
                {customGlbUrl
                  ? "사용자 .glb 적용됨"
                  : usingRealSample
                    ? "07_stream_photo_glb_current.glb"
                    : "내장 샘플 3D 두상"}
              </span>
              <div className="flex shrink-0 gap-1.5">
                {customGlbUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      URL.revokeObjectURL(customGlbUrl);
                      setCustomGlbUrl(null);
                      setSimResult((prev) =>
                        prev?.bust3d
                          ? {
                              ...prev,
                              bust3d: {
                                ...prev.bust3d,
                                glbs: {
                                  current: { scenario: "current", url: sampleUrls.current },
                                  managed_day_7: { scenario: "managed_day_7", url: sampleUrls.managed_day_7 },
                                  managed_day_14: { scenario: "managed_day_14", url: sampleUrls.managed_day_14 },
                                  unmanaged_day_7: { scenario: "unmanaged_day_7", url: sampleUrls.unmanaged_day_7 },
                                },
                              },
                            }
                          : prev,
                      );
                    }}
                    className="inline-flex items-center gap-1 rounded-full bg-[#F4F5F4] px-2.5 py-1 type-caption"
                  >
                    <RotateCcw className="size-3" />
                    초기화
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => customGlbInputRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded-full bg-brand px-3 py-1 type-caption font-semibold pressable"
                >
                  <Upload className="size-3" />
                  .glb 변경
                </button>
              </div>
            </div>
          </div>
        )}
      </section>

      {tab === "instant" ? (
        <ReportPreviewSection
          bust3d={instantBust3d}
          referToClinician={simulateReferral}
        />
      ) : (
        <div className="flex flex-col gap-4">
          {!simRunning && !simFinished ? (
            <>
              <PhotoCaptureStep
                photos={photos}
                onChange={setPhotos}
                qualityFeedback={
                  simulateRetakeGate
                    ? {
                        retakeRecommended: true,
                        issues: [
                          "역광으로 인해 볼 부위 피부 광학 분석이 어려워요.",
                          "정면 조명을 마주 보고 흔들림 없이 다시 촬영해 주세요.",
                        ],
                      }
                    : null
                }
                onConfirm={startSseSimulation}
                onSkip={startSseSimulation}
              />

              {/* 리사이즈 검증 결과 표시 */}
              {Object.values(photos).length > 0 && (
                <section className="flex flex-col gap-1.5 rounded-panel border border-border bg-surface px-4 py-3.5 type-caption">
                  <p className="font-semibold">클라이언트 리사이즈 결과 (명세서 2.1 검증)</p>
                  {Object.values(photos).map((p) =>
                    p ? (
                      <p key={p.slot} className="text-muted-foreground">
                        · {p.slot}: {p.width}×{p.height}px (짧은 변 {p.shortEdge}px) · 약{" "}
                        {Math.round((p.dataUrl.length * 0.75) / 1024)}KB
                      </p>
                    ) : null,
                  )}
                  <p className="text-muted-foreground">
                    전송 배열 길이(images_base64): {orderedImages.length}장
                  </p>
                </section>
              )}

              <button
                type="button"
                onClick={startSseSimulation}
                className="flex h-[50px] w-full items-center justify-center gap-1.5 rounded-full bg-brand type-body font-semibold text-foreground pressable"
              >
                <Play className="size-4" />
                SSE 사진 분석 흐름 바로 보기
              </button>
            </>
          ) : (
            <div className="flex flex-col gap-4">
              {/* Figma "(사진분석)" 화면 그대로 재현 (report_ready 이전) */}
              {!simResult && simRunning ? (
                <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
                  <Image
                    src="/images/consult-character.png"
                    alt=""
                    width={122}
                    height={130}
                    className="animate-pulse"
                  />
                  <h2 className="mt-2 type-section">피부 상태를 분석하고 있어요</h2>
                  <p className="type-body text-muted-foreground">{simStatusKo}</p>
                  <div className="mt-5 h-1.5 w-[240px] overflow-hidden rounded-full bg-[#E8EAE8]">
                    <div
                      className="h-full rounded-full bg-brand transition-all duration-300"
                      style={{
                        width: `${Math.round((simStep / MODEL_A_STAGES.length) * 100)}%`,
                      }}
                    />
                  </div>
                </div>
              ) : (
                <section className="flex flex-col gap-2.5 rounded-[20px] bg-[#F4F5F4] px-4 py-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="type-caption font-semibold">
                      {simRunning ? simStatusKo : "분석 및 3D 시뮬레이션이 모두 준비됐어요"}
                    </p>
                    <span className="shrink-0 type-caption text-muted-foreground">
                      {simStep}/{MODEL_A_STAGES.length}
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface">
                    <div
                      className="h-full rounded-full bg-brand transition-all duration-300"
                      style={{
                        width: `${simFinished ? 100 : Math.round((simStep / MODEL_A_STAGES.length) * 100)}%`,
                      }}
                    />
                  </div>
                  <div className="flex gap-2 pt-1">
                    <Button
                      variant="secondary"
                      size="sm"
                      className="rounded-full"
                      onClick={() => {
                        clearSimTimers();
                        setSimRunning(false);
                        setSimFinished(false);
                        setSimResult(null);
                      }}
                    >
                      사진 단계로
                    </Button>
                    <Button size="sm" className="rounded-full" onClick={startSseSimulation}>
                      다시 재생
                    </Button>
                  </div>
                </section>
              )}

              {simCaptureQuality?.retakeRecommended && (
                <section
                  role="alert"
                  className="flex flex-col gap-2 rounded-panel border border-caution/50 bg-surface px-5 py-4"
                >
                  <p className="flex items-center gap-1.5 type-body-strong text-caution">
                    <AlertTriangle className="size-4 shrink-0" />
                    촬영 품질 게이트 (vision_ready)
                  </p>
                  <ul className="list-disc pl-4 type-caption">
                    {simCaptureQuality.issues.map((issue, idx) => (
                      <li key={idx}>{issue}</li>
                    ))}
                  </ul>
                  <Button
                    variant="secondary"
                    size="cta"
                    onClick={() => {
                      clearSimTimers();
                      setSimRunning(false);
                      setSimFinished(false);
                    }}
                  >
                    다시 촬영하기
                  </Button>
                </section>
              )}

              {simResult && (
                <ReportPreviewSection
                  bust3d={simResult.bust3d}
                  isStreaming={simRunning}
                  referToClinician={simulateReferral}
                />
              )}
            </div>
          )}
        </div>
      )}
    </main>
  );
}

function ReportPreviewSection({
  bust3d,
  isStreaming = false,
  referToClinician,
}: {
  bust3d?: Bust3dPayload;
  isStreaming?: boolean;
  referToClinician: boolean;
}) {
  const csr = MOCK_REPORT_BASE.causeSolutionReport!;
  const ip = MOCK_REPORT_BASE.ingredientProfile!;

  return (
    <>
      {referToClinician && (
        <section role="alert" className="rounded-panel bg-brand px-5 py-4 type-body-strong">
          {csr.referralNotice}
        </section>
      )}

      {/* 3D 뷰어 (unavailable 시 자동으로 숨겨지고 폴백 안내만 노출) */}
      {(bust3d || isStreaming) && bust3d?.status !== "unavailable" ? (
        <Bust3dViewer bust3d={bust3d} isStreaming={isStreaming} />
      ) : (
        bust3d?.status === "unavailable" && (
          <section className="rounded-[22px] bg-[#F4F5F4] px-5 py-4 type-caption text-muted-foreground">
            현재 3D 두상 시뮬레이션을 생성할 수 없는 상태여서 분석 리포트와 성분 가이드를 먼저 안내해 드려요.
          </section>
        )
      )}

      <RevisitSummaryCard revisit={MOCK_REPORT_BASE.revisitSummary} />

      <section className="flex flex-col gap-4 rounded-[22px] bg-[#F4F5F4] p-4">
        <div className="flex flex-col gap-2.5">
          <h3 className="flex items-center gap-1.5 px-1 type-body-strong">
            <span aria-hidden className="size-3 rounded-full bg-brand-strong" />
            <span className="text-brand-strong">DO</span>
            <span>· 지금 해야 할 행동</span>
          </h3>
          <ul className="flex flex-col gap-2 rounded-[16px] bg-surface px-4 py-3.5 type-body">
            {csr.pairs.map((p, idx) => (
              <li key={idx}>{p.solution}</li>
            ))}
          </ul>
        </div>
        <div className="flex flex-col gap-2.5">
          <h3 className="flex items-center gap-1.5 px-1 type-body-strong">
            <span aria-hidden className="size-3 rounded-full bg-caution" />
            <span className="text-caution">DON&apos;T</span>
            <span>· 피해야 할 행동</span>
          </h3>
          <ul className="flex flex-col gap-2 rounded-[16px] bg-surface px-4 py-3.5 type-body">
            {ip.caution.map((g) => (
              <li key={g.key}>{g.labelKo} 주의하기</li>
            ))}
          </ul>
        </div>
        {csr.summary && (
          <p className="px-1 type-caption text-muted-foreground">{csr.summary}</p>
        )}
      </section>

      <Skin3dRegionsCard skin3d={MOCK_REPORT_BASE.skin3dPayload} />

      <IngredientProfileDetailCard profile={ip} />

      <ModelANoticesFooter
        reportNotice={csr.notice}
        simulationNotice={MOCK_REPORT_BASE.skin3dPayload?.simulationNotice}
        defaultNotice={DEFAULT_NOTICE}
      />
    </>
  );
}

function TogglePill({
  active,
  onClick,
  label,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "rounded-full border px-2.5 py-1 type-caption transition-colors",
        active
          ? "border-foreground bg-foreground font-medium text-surface"
          : "border-border bg-surface text-muted-foreground",
      )}
    >
      {label}
    </button>
  );
}
