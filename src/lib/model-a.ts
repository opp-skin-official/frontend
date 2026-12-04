"use client";

import { useQuery } from "@tanstack/react-query";
import { API_BASE_URL, readXsrfToken } from "@/lib/api/client";
import type { ConsultView, ReportView } from "@/lib/consult";
import type { ResizedPhoto } from "@/lib/image-resize";

/**
 * 백엔드 Model A v5.3.0 엔드포인트 (브랜치 feat/face-scan-3d 명세 기준)
 * - 동의: POST /api/face-scans/consent -> 204
 * - 스캔(SSE): POST /api/face-scans (multipart/form-data: photos, consultationId?)
 * - 최근 완료 스캔 조회: GET /api/face-scans/latest
 * - 단건 스캔 조회: GET /api/face-scans/{id}
 */
export const FACE_SCANS_BASE_PATH = "/api/face-scans";

/** 3.1 stage 이벤트 기본 한국어 문구 목록 */
export const MODEL_A_STAGES = [
  "vision_qc",
  "sub_agents",
  "report_slm",
  "bust_3d_fit",
  "bust_3d_texture",
  "bust_3d_bake",
] as const;

export type ModelAStageKey = (typeof MODEL_A_STAGES)[number] | (string & {});

export const STAGE_STATUS_KO: Record<string, string> = {
  vision_qc: "사진 화질 및 6개 부위 피부 광학 분석 중...",
  sub_agents: "피부 상태·성향·환경 서브에이전트 종합 추론 중...",
  report_slm: "원인·솔루션 리포트 및 3D 피부 오버레이 생성 중...",
  bust_3d_fit: "개인화 3D 두상 랜드마크·형상 정밀 정렬 중...",
  bust_3d_texture: "2K PBR 피부 결·모공·눈·입술 텍스처 합성 중...",
  bust_3d_bake: "맞춤 경과 시뮬레이션 3D GLB 생성 중...",
};

/** 4.2 4단계 시나리오 탭 매핑 */
export const BUST_SCENARIOS = [
  "current",
  "managed_day_7",
  "managed_day_14",
  "unmanaged_day_7",
] as const;

export type BustScenarioKey = (typeof BUST_SCENARIOS)[number];

export const BUST_SCENARIO_META: Record<
  BustScenarioKey,
  { label: string; description: string }
> = {
  current: {
    label: "현재 상태",
    description: "입력 사진 기반 현재 피부 결·트러블·요철 3D 두상",
  },
  managed_day_7: {
    label: "관리 7일 후",
    description: "권장 루틴 실천 시 7일 경과 시뮬레이션",
  },
  managed_day_14: {
    label: "관리 14일 후",
    description: "권장 루틴 실천 시 14일 경과 시뮬레이션",
  },
  unmanaged_day_7: {
    label: "비관리 7일 후",
    description: "관리 미실천 시 7일 경과 시뮬레이션",
  },
};

export type CaptureQuality = {
  retakeRecommended: boolean;
  issues: string[];
};

export type BustQualityGate = {
  status: "ok" | "warn" | string;
  warnings: string[];
};

export type BustGlbEntry = {
  scenario: BustScenarioKey;
  /** S3 presigned URL (https://...) 또는 로컬 백엔드 경로 (/api/face-scans/{id}/models/{scenario}) */
  url?: string;
  glbBase64?: string;
  day?: number;
  sizeBytes?: number;
  sha256?: string;
};

export type Bust3dPayload = {
  status: "ok" | "ready" | "partial" | "unavailable" | string;
  mode?: "3-view" | "1-view" | string;
  qualityGate?: BustQualityGate;
  glbs: Partial<Record<BustScenarioKey, BustGlbEntry>>;
};

export type SkinRegionKey =
  | "FOREHEAD"
  | "CHEEK_LEFT"
  | "CHEEK_RIGHT"
  | "NOSE"
  | "CHIN"
  | "EYE_AREA";

export type SkinRegionStatus = {
  region: SkinRegionKey;
  summary?: string;
  score?: number;
  severity?: string | number;
  concerns?: string[];
  hydration?: string | number;
  erythema?: string | number;
  pores?: string | number;
};

export type SkinTimelinePoint = {
  scenario?: string;
  day?: number;
  label?: string;
  summary?: string;
};

export type Skin3dPayload = {
  regions: Partial<Record<SkinRegionKey, SkinRegionStatus>>;
  timelineSimulation?: SkinTimelinePoint[] | Record<string, unknown>;
  actualDelta?: string | Record<string, unknown> | null;
  simulationNotice?: string;
};

export type IngredientItem = {
  key?: string;
  labelKo?: string;
  inci?: string;
  reason?: string;
};

export type IngredientConflictAlert = {
  ingredients?: string[];
  message: string;
};

export type IngredientProfilePayload = {
  recommended: IngredientItem[];
  caution: IngredientItem[];
  regionalSplit?: Record<string, string[]>;
  conflictAlerts: IngredientConflictAlert[];
};

export type CauseSolutionPairPayload = {
  regions?: string[];
  observation?: string;
  cause?: string;
  solution?: string;
  confidence?: string;
};

export type CauseSolutionReportPayload = {
  summary?: string;
  pairs: CauseSolutionPairPayload[];
  notice?: string;
  referToClinician?: boolean;
  referralNotice?: string;
};

export type RevisitSummaryPayload = {
  summary?: string;
  improved?: string[];
  worsened?: string[];
  unchanged?: string[];
  deltaSummary?: string;
};

export type FaceScanStatus = "RUNNING" | "DONE" | "FAILED";

/**
 * 프론트엔드에서 사용하는 통합 Model A v5.3.0 / FaceScan 결과 객체.
 * 주의(명세서 1.3): internal_audit 필드는 절대 포함·저장·렌더링하지 않는다.
 */
export type ModelAAnalysisResult = {
  scanId?: number;
  status?: FaceScanStatus;
  createdAt?: string;
  requestId?: string;
  consultationId?: number;
  consult?: ConsultView;
  reportView?: ReportView;
  captureQuality?: CaptureQuality;
  causeSolutionReport?: CauseSolutionReportPayload;
  ingredientProfile?: IngredientProfilePayload;
  skin3dPayload?: Skin3dPayload;
  revisitSummary?: RevisitSummaryPayload | null;
  bust3d?: Bust3dPayload;
};

export type FaceScanStreamHandlers = {
  onStage?: (stage: {
    stage: ModelAStageKey;
    statusKo: string;
    stepIndex: number;
    totalSteps: number;
  }) => void;
  onVisionReady?: (captureQuality: CaptureQuality) => void;
  onReportReady?: (partial: ModelAAnalysisResult) => void;
  onGlbReady?: (scenario: BustScenarioKey, entry: BustGlbEntry, bust3d: Bust3dPayload) => void;
  onFinal?: (result: ModelAAnalysisResult) => void;
  onError?: (message: string, code?: string) => void;
};

/** 상담 상세 페이지(/consult/[id])로 이동했을 때 방금 스캔한 데이터를 즉시 이어서 보여 주기 위한 메모리 캐시 */
const consultResultCache = new Map<number, ModelAAnalysisResult>();
const scanResultCache = new Map<number, ModelAAnalysisResult>();

export function saveModelAResultForConsult(consultationId: number, result: ModelAAnalysisResult) {
  const clean = stripInternalAudit(result);
  consultResultCache.set(consultationId, clean);
  if (clean.scanId != null) {
    scanResultCache.set(clean.scanId, clean);
  }
}

export function getModelAResultForConsult(consultationId: number): ModelAAnalysisResult | undefined {
  return consultResultCache.get(consultationId);
}

export function getModelAResultForScan(scanId: number): ModelAAnalysisResult | undefined {
  return scanResultCache.get(scanId);
}

/**
 * GLTFLoader가 로드할 URL 준비:
 * - 운영 S3 presigned URL (https://...)이나 프론트 정적 에셋(/samples/...), blob:/data: URL은 그대로 반환
 * - 로컬 개발 환경의 백엔드 상대 경로(/api/face-scans/{id}/models/{scenario})나 API_BASE_URL 경로는
 *   로그인 세션 쿠키(credentials: "include")가 필요하므로 인증 fetch로 Blob을 받아 Object URL로 반환!
 */
export async function prepareGlbUrlForLoader(
  entry?: BustGlbEntry | null,
  signal?: AbortSignal,
): Promise<{ url: string; revoke?: () => void } | null> {
  if (!entry) return null;

  if (entry.url) {
    const isBackendApiPath =
      entry.url.startsWith("/api/") || entry.url.startsWith(`${API_BASE_URL}/api/`);

    if (!isBackendApiPath) {
      return { url: entry.url };
    }

    const fullUrl = entry.url.startsWith("http") ? entry.url : `${API_BASE_URL}${entry.url}`;
    const res = await fetch(fullUrl, {
      method: "GET",
      credentials: "include",
      signal,
    });
    if (!res.ok) {
      throw new Error(`3D 모델 다운로드 실패 (${res.status})`);
    }
    const blob = await res.blob();
    const objectUrl = URL.createObjectURL(blob);
    return { url: objectUrl, revoke: () => URL.revokeObjectURL(objectUrl) };
  }

  if (!entry.glbBase64) return null;
  const raw = entry.glbBase64.startsWith("data:")
    ? entry.glbBase64.slice(entry.glbBase64.indexOf(",") + 1)
    : entry.glbBase64;

  try {
    const binary = atob(raw);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const blob = new Blob([bytes], { type: "model/gltf-binary" });
    const objectUrl = URL.createObjectURL(blob);
    return { url: objectUrl, revoke: () => URL.revokeObjectURL(objectUrl) };
  } catch {
    return null;
  }
}

/**
 * 1. 스캔 동의 API (스캔 전 1회): POST /api/face-scans/consent -> 204
 * 동의하지 않고 스캔하면 403이 반환되므로 스캔 전 호출한다.
 */
let consentGrantedInSession = false;

export async function grantFaceScanConsent(): Promise<void> {
  if (consentGrantedInSession) return;
  const token = readXsrfToken();
  const res = await fetch(`${API_BASE_URL}${FACE_SCANS_BASE_PATH}/consent`, {
    method: "POST",
    credentials: "include",
    headers: {
      ...(token ? { "X-XSRF-TOKEN": token } : {}),
    },
  });
  if (res.status === 401) {
    throw new Error("로그인이 필요해요.");
  }
  if (!res.ok && res.status !== 204) {
    throw new Error(`얼굴 분석 동의 처리에 실패했어요. (${res.status})`);
  }
  consentGrantedInSession = true;
}

/**
 * 2. 얼굴 스캔 SSE 스트리밍 실행: POST /api/face-scans (multipart/form-data, 응답 text/event-stream)
 * - photos: 파일 1~3장 (정면 / 정면·좌·우), JPG·PNG·WEBP, 장당 5MB 이하
 * - consultationId: (선택) 연결할 문진 상담 id
 * - 이벤트 순서: stage -> report -> model (최대 4번) -> done | error
 */
export async function streamFaceScanAnalysis(
  params: {
    photos: ResizedPhoto[];
    consultationId?: number;
    photoMode?: "3-view" | "1-view";
  },
  handlers: FaceScanStreamHandlers,
  signal?: AbortSignal,
): Promise<ModelAAnalysisResult | null> {
  // 스캔 전 동의 보장
  try {
    await grantFaceScanConsent();
  } catch (e) {
    handlers.onError?.((e as Error).message || "얼굴 분석 동의 처리에 실패했어요.");
    return null;
  }

  const buildFormData = () => {
    const fd = new FormData();
    for (const p of params.photos) {
      fd.append("photos", p.blob, p.uploadFileName);
    }
    if (params.consultationId != null) {
      fd.append("consultationId", String(params.consultationId));
    }
    return fd;
  };

  const doFetch = async () => {
    const token = readXsrfToken();
    return fetch(`${API_BASE_URL}${FACE_SCANS_BASE_PATH}`, {
      method: "POST",
      credentials: "include",
      signal,
      headers: {
        Accept: "text/event-stream",
        ...(token ? { "X-XSRF-TOKEN": token } : {}),
      },
      body: buildFormData(),
    });
  };

  let response: Response;
  try {
    response = await doFetch();
    // 혹시 세션 만료 후 재로그인 등으로 미동의(403)가 뜬 경우 동의 API 강제 재호출 후 1회 재시도
    if (response.status === 403) {
      consentGrantedInSession = false;
      await grantFaceScanConsent();
      response = await doFetch();
    }
  } catch (e) {
    if ((e as Error).name === "AbortError") return null;
    handlers.onError?.("서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.");
    return null;
  }

  if (!response.ok || !response.body) {
    const errBody = (await response.json().catch(() => null)) as {
      detail?: string;
      message?: string;
      code?: string;
    } | null;
    const msg =
      response.status === 401
        ? "로그인이 필요해요."
        : response.status === 403
          ? "얼굴 사진 분석 동의가 필요해요."
          : errBody?.detail ?? errBody?.message ?? `스캔을 시작하지 못했어요. (${response.status})`;
    handlers.onError?.(msg, errBody?.code);
    return null;
  }

  const inferredMode: "3-view" | "1-view" =
    params.photoMode ?? (params.photos.length >= 3 ? "3-view" : "1-view");

  let accumulated: ModelAAnalysisResult = {
    consultationId: params.consultationId,
    bust3d: {
      status: "partial",
      mode: inferredMode,
      glbs: {},
    },
  };
  let finished = false;
  let abortedWithError = false;

  const dispatch = (eventName: string, dataText: string) => {
    if (!dataText) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(dataText);
    } catch {
      return;
    }
    const payload = stripInternalAudit(parsed);
    if (!isRecord(payload)) return;

    const event =
      eventName !== "message"
        ? eventName
        : typeof payload.event === "string"
          ? payload.event
          : typeof payload.type === "string"
            ? payload.type
            : "message";

    // event: stage -> {"step":1,"stage":"vision_qc","message":"사진 화질 및 6개 부위 피부 광학 분석 중..."}
    if (event === "stage") {
      const stageKey = typeof payload.stage === "string" ? payload.stage : "vision_qc";
      const statusKo =
        typeof payload.message === "string"
          ? payload.message
          : typeof payload.status_ko === "string"
            ? payload.status_ko
            : STAGE_STATUS_KO[stageKey] ?? "피부 상태를 분석하고 있어요...";
      const idx = MODEL_A_STAGES.indexOf(stageKey as (typeof MODEL_A_STAGES)[number]);
      const stepIndex = typeof payload.step === "number" ? payload.step : idx >= 0 ? idx + 1 : 1;
      const totalSteps =
        typeof payload.total_steps === "number" ? payload.total_steps : MODEL_A_STAGES.length;
      handlers.onStage?.({ stage: stageKey, statusKo, stepIndex, totalSteps });
      return;
    }

    // 호환용: 별도 vision_ready 이벤트가 오는 경우
    if (event === "vision_ready") {
      accumulated = normalizeModelAPayload(payload, accumulated);
      if (accumulated.captureQuality) {
        handlers.onVisionReady?.(accumulated.captureQuality);
      }
      return;
    }

    // event: report -> {"scanId":12, "report":{...}, "captureQuality":{...}, "skin3d":{...}, "revisit":{...}}
    if (event === "report" || event === "report_ready") {
      accumulated = normalizeModelAPayload(payload, accumulated);
      if (accumulated.captureQuality) {
        handlers.onVisionReady?.(accumulated.captureQuality);
      }
      handlers.onReportReady?.(accumulated);
      return;
    }

    // event: model -> {"scenario":"current","day":0,"url":"https://...","sizeBytes":4029272}
    if (event === "model" || event === "glb_ready") {
      const scenarioRaw = payload.scenario;
      if (
        typeof scenarioRaw === "string" &&
        (BUST_SCENARIOS as readonly string[]).includes(scenarioRaw)
      ) {
        const scenario = scenarioRaw as BustScenarioKey;
        const entry = parseGlbEntry(scenario, payload);
        if (entry) {
          const nextBust: Bust3dPayload = {
            status: accumulated.bust3d?.status ?? "partial",
            mode: accumulated.bust3d?.mode ?? inferredMode,
            qualityGate: accumulated.bust3d?.qualityGate,
            glbs: {
              ...accumulated.bust3d?.glbs,
              [scenario]: entry,
            },
          };
          accumulated = { ...accumulated, bust3d: nextBust };
          handlers.onGlbReady?.(scenario, entry, nextBust);
        }
      }
      return;
    }

    // event: done -> {"scanId":12,"bustStatus":"ok","models":["current",...]}
    if (event === "done" || event === "final") {
      finished = true;
      accumulated = normalizeModelAPayload(payload, accumulated);
      if (accumulated.bust3d && accumulated.bust3d.status === "partial") {
        accumulated = {
          ...accumulated,
          bust3d: { ...accumulated.bust3d, status: "ok" },
        };
      }
      accumulated.status = "DONE";
      if (accumulated.consultationId != null) {
        saveModelAResultForConsult(accumulated.consultationId, accumulated);
      } else if (accumulated.scanId != null) {
        scanResultCache.set(accumulated.scanId, accumulated);
      }
      handlers.onFinal?.(accumulated);
      return;
    }

    // event: error -> {"code":"TIMEOUT","message":"분석이 늦어지고 있어요. 잠시 후 다시 시도해 주세요."}
    if (event === "error") {
      finished = true;
      abortedWithError = true;
      const code = typeof payload.code === "string" ? payload.code : undefined;
      const errMsg =
        typeof payload.message === "string"
          ? payload.message
          : typeof payload.detail === "string"
            ? payload.detail
            : "분석 중 오류가 발생했어요. 잠시 후 다시 시도해 주세요.";
      handlers.onError?.(errMsg, code);
    }
  };

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      let end: number;
      while ((end = buffer.search(/\r?\n\r?\n/)) >= 0) {
        const block = buffer.slice(0, end);
        buffer = buffer.slice(buffer[end] === "\r" ? end + 4 : end + 2);
        let event = "message";
        const dataLines: string[] = [];
        for (const line of block.split(/\r?\n/)) {
          if (line.startsWith("event:")) event = line.slice(6).trim();
          else if (line.startsWith("data:")) dataLines.push(line.slice(5).replace(/^ /, ""));
        }
        dispatch(event, dataLines.join("\n"));
      }
    }
  } catch (e) {
    if ((e as Error).name === "AbortError") return null;
    handlers.onError?.("네트워크 연결이 끊어졌어요. 다시 시도해 주세요.");
    return null;
  }

  if (abortedWithError) return null;
  if (!finished) {
    if (accumulated.causeSolutionReport || accumulated.reportView) {
      if (accumulated.consultationId != null) {
        saveModelAResultForConsult(accumulated.consultationId, accumulated);
      } else if (accumulated.scanId != null) {
        scanResultCache.set(accumulated.scanId, accumulated);
      }
      handlers.onFinal?.(accumulated);
      return accumulated;
    }
    handlers.onError?.("분석 연결이 중간에 끊겼어요. 다시 시도해 주세요.");
    return null;
  }

  return accumulated;
}

/**
 * 3. 스캔 결과 조회 API:
 * - GET /api/face-scans/latest (없으면 404 -> null)
 * - GET /api/face-scans/{id}
 */
export async function fetchLatestFaceScan(): Promise<ModelAAnalysisResult | null> {
  const res = await fetch(`${API_BASE_URL}${FACE_SCANS_BASE_PATH}/latest`, {
    method: "GET",
    credentials: "include",
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`최근 3D 얼굴 기록을 불러오지 못했어요. (${res.status})`);
  }
  const json = await res.json();
  const normalized = normalizeModelAPayload(json);
  if (normalized.scanId != null) scanResultCache.set(normalized.scanId, normalized);
  if (normalized.consultationId != null) {
    consultResultCache.set(normalized.consultationId, normalized);
  }
  return normalized;
}

export async function fetchFaceScanById(id: number): Promise<ModelAAnalysisResult> {
  const res = await fetch(`${API_BASE_URL}${FACE_SCANS_BASE_PATH}/${id}`, {
    method: "GET",
    credentials: "include",
  });
  if (res.status === 404) {
    throw new Error("스캔 기록을 찾을 수 없어요.");
  }
  if (!res.ok) {
    throw new Error(`스캔 기록을 불러오지 못했어요. (${res.status})`);
  }
  const json = await res.json();
  const normalized = normalizeModelAPayload(json);
  if (normalized.scanId != null) scanResultCache.set(normalized.scanId, normalized);
  return normalized;
}

export function useLatestFaceScan(enabled = true) {
  return useQuery({
    queryKey: ["face-scan", "latest"],
    enabled,
    queryFn: fetchLatestFaceScan,
    retry: 1,
  });
}

export function useFaceScan(id: number | null) {
  return useQuery({
    queryKey: ["face-scan", id],
    enabled: id != null && !Number.isNaN(id),
    queryFn: () => fetchFaceScanById(id!),
    retry: (count, error) => error.message !== "스캔 기록을 찾을 수 없어요." && count < 2,
  });
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** 명세서 1.3 보안 원칙: internal_audit 필드는 내부 디버깅·로깅 전용이므로 제거한다. */
function stripInternalAudit<T>(obj: T): T {
  if (!isRecord(obj)) return obj;
  const clone: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k === "internal_audit" || k === "internalAudit") continue;
    clone[k] = isRecord(v) ? stripInternalAudit(v) : v;
  }
  return clone as T;
}

export function normalizeCaptureQuality(raw: unknown): CaptureQuality | undefined {
  if (!isRecord(raw)) return undefined;
  const cq = isRecord(raw.capture_quality)
    ? raw.capture_quality
    : isRecord(raw.captureQuality)
      ? raw.captureQuality
      : raw;
  const retake = cq.retake_recommended === true || cq.retakeRecommended === true;
  const issues = Array.isArray(cq.issues)
    ? cq.issues.filter((x): x is string => typeof x === "string")
    : [];
  if (!("retake_recommended" in cq) && !("retakeRecommended" in cq) && issues.length === 0) {
    return undefined;
  }
  return { retakeRecommended: retake, issues };
}

function normalizeIngredientList(list: unknown): IngredientItem[] {
  if (!Array.isArray(list)) return [];
  return list
    .map((item): IngredientItem | null => {
      if (typeof item === "string") return { labelKo: item, key: item };
      if (!isRecord(item)) return null;
      return {
        key: typeof item.key === "string" ? item.key : undefined,
        labelKo:
          typeof item.label_ko === "string"
            ? item.label_ko
            : typeof item.labelKo === "string"
              ? item.labelKo
              : typeof item.name === "string"
                ? item.name
                : undefined,
        inci: typeof item.inci === "string" ? item.inci : undefined,
        reason: typeof item.reason === "string" ? item.reason : undefined,
      };
    })
    .filter((x): x is IngredientItem => x !== null);
}

export function normalizeModelAPayload(
  rawInput: unknown,
  prev?: ModelAAnalysisResult,
): ModelAAnalysisResult {
  const raw = stripInternalAudit(rawInput);
  const next: ModelAAnalysisResult = { ...prev };
  if (!isRecord(raw)) return next;

  if (typeof raw.request_id === "string") next.requestId = raw.request_id;
  if (typeof raw.requestId === "string") next.requestId = raw.requestId;

  if (typeof raw.scanId === "number") next.scanId = raw.scanId;
  if (typeof raw.id === "number" && ("bustStatus" in raw || "models" in raw || "skin3d" in raw)) {
    next.scanId = raw.id;
  }
  if (typeof raw.status === "string" && ["RUNNING", "DONE", "FAILED"].includes(raw.status)) {
    next.status = raw.status as FaceScanStatus;
  }
  if (typeof raw.createdAt === "string") next.createdAt = raw.createdAt;
  if (typeof raw.consultationId === "number") next.consultationId = raw.consultationId;

  const consultObj = isRecord(raw.consultation)
    ? raw.consultation
    : isRecord(raw.consult)
      ? raw.consult
      : "answers" in raw
        ? raw
        : undefined;

  if (consultObj) {
    next.consult = consultObj as unknown as ConsultView;
    if (typeof consultObj.id === "number" && !next.consultationId) {
      next.consultationId = consultObj.id;
    }
  }

  const cq = normalizeCaptureQuality(raw);
  if (cq) next.captureQuality = cq;

  // report 객체 매핑 (백엔드 ReportView 형태 + Model A cause_solution_report 형태 모두 지원)
  const csrRaw = isRecord(raw.cause_solution_report)
    ? raw.cause_solution_report
    : isRecord(raw.causeSolutionReport)
      ? raw.causeSolutionReport
      : isRecord(raw.report)
        ? raw.report
        : undefined;

  if (isRecord(raw.report)) {
    next.reportView = raw.report as unknown as ReportView;
  }

  if (csrRaw) {
    const rawPairs = Array.isArray(csrRaw.cause_solution_pairs)
      ? csrRaw.cause_solution_pairs
      : Array.isArray(csrRaw.causeSolutionPairs)
        ? csrRaw.causeSolutionPairs
        : Array.isArray(csrRaw.pairs)
          ? csrRaw.pairs
          : [];
    next.causeSolutionReport = {
      summary:
        typeof csrRaw.summary === "string"
          ? csrRaw.summary
          : next.causeSolutionReport?.summary,
      pairs: rawPairs.filter(isRecord).map((p) => ({
        regions: Array.isArray(p.regions)
          ? p.regions.filter((r): r is string => typeof r === "string")
          : undefined,
        observation: typeof p.observation === "string" ? p.observation : undefined,
        cause: typeof p.cause === "string" ? p.cause : undefined,
        solution: typeof p.solution === "string" ? p.solution : undefined,
        confidence: typeof p.confidence === "string" ? p.confidence : undefined,
      })),
      notice:
        typeof csrRaw.notice === "string" ? csrRaw.notice : next.causeSolutionReport?.notice,
      referToClinician:
        typeof csrRaw.refer_to_clinician === "boolean"
          ? csrRaw.refer_to_clinician
          : typeof csrRaw.referToClinician === "boolean"
            ? csrRaw.referToClinician
            : next.causeSolutionReport?.referToClinician,
      referralNotice:
        typeof csrRaw.referral_notice === "string"
          ? csrRaw.referral_notice
          : typeof csrRaw.referralNotice === "string"
            ? csrRaw.referralNotice
            : next.causeSolutionReport?.referralNotice,
    };

    // 백엔드 ReportView의 recommendedIngredients / cautionIngredients도 ingredientProfile로 동기화
    if (
      Array.isArray(csrRaw.recommendedIngredients) ||
      Array.isArray(csrRaw.cautionIngredients)
    ) {
      next.ingredientProfile = {
        recommended: normalizeIngredientList(csrRaw.recommendedIngredients),
        caution: normalizeIngredientList(csrRaw.cautionIngredients),
        regionalSplit: next.ingredientProfile?.regionalSplit,
        conflictAlerts: next.ingredientProfile?.conflictAlerts ?? [],
      };
    }
  }

  // ingredient_profile 원본도 함께 오는 경우 병합
  const ipRaw = isRecord(raw.ingredient_profile)
    ? raw.ingredient_profile
    : isRecord(raw.ingredientProfile)
      ? raw.ingredientProfile
      : undefined;
  if (ipRaw) {
    const regionalSplitRaw = isRecord(ipRaw.regional_split)
      ? ipRaw.regional_split
      : isRecord(ipRaw.regionalSplit)
        ? ipRaw.regionalSplit
        : undefined;
    const regionalSplit: Record<string, string[]> | undefined = regionalSplitRaw
      ? Object.fromEntries(
          Object.entries(regionalSplitRaw).map(([region, vals]) => [
            region,
            Array.isArray(vals)
              ? vals
                  .map((v) =>
                    typeof v === "string"
                      ? v
                      : isRecord(v)
                        ? String(v.label_ko ?? v.labelKo ?? v.key ?? "")
                        : "",
                  )
                  .filter(Boolean)
              : typeof vals === "string"
                ? [vals]
                : [],
          ]),
        )
      : undefined;

    const rawAlerts = Array.isArray(ipRaw.conflict_alerts)
      ? ipRaw.conflict_alerts
      : Array.isArray(ipRaw.conflictAlerts)
        ? ipRaw.conflictAlerts
        : [];
    const conflictAlerts: IngredientConflictAlert[] = rawAlerts
      .map((a): IngredientConflictAlert | null => {
        if (typeof a === "string") return { message: a };
        if (!isRecord(a)) return null;
        const msg =
          typeof a.message === "string"
            ? a.message
            : typeof a.reason === "string"
              ? a.reason
              : typeof a.alert === "string"
                ? a.alert
                : "";
        if (!msg) return null;
        return {
          ingredients: Array.isArray(a.ingredients)
            ? a.ingredients.filter((x): x is string => typeof x === "string")
            : undefined,
          message: msg,
        };
      })
      .filter((x): x is IngredientConflictAlert => x !== null);

    next.ingredientProfile = {
      recommended:
        ipRaw.recommended !== undefined
          ? normalizeIngredientList(ipRaw.recommended)
          : next.ingredientProfile?.recommended ?? [],
      caution:
        ipRaw.caution !== undefined
          ? normalizeIngredientList(ipRaw.caution)
          : next.ingredientProfile?.caution ?? [],
      regionalSplit: regionalSplit ?? next.ingredientProfile?.regionalSplit,
      conflictAlerts,
    };
  }

  // skin3d (백엔드 필드명 `skin3d` + 원본 `skin3d_payload` 모두 지원)
  const s3dRaw = isRecord(raw.skin3d)
    ? raw.skin3d
    : isRecord(raw.skin3d_payload)
      ? raw.skin3d_payload
      : isRecord(raw.skin3dPayload)
        ? raw.skin3dPayload
        : undefined;
  if (s3dRaw) {
    const regionsRaw = isRecord(s3dRaw.regions) ? s3dRaw.regions : {};
    const regions: Partial<Record<SkinRegionKey, SkinRegionStatus>> = {};
    const knownKeys: SkinRegionKey[] = [
      "FOREHEAD",
      "CHEEK_LEFT",
      "CHEEK_RIGHT",
      "NOSE",
      "CHIN",
      "EYE_AREA",
    ];
    for (const key of knownKeys) {
      const r = regionsRaw[key] ?? regionsRaw[key.toLowerCase()];
      if (typeof r === "string") {
        regions[key] = { region: key, summary: r };
      } else if (isRecord(r)) {
        regions[key] = {
          region: key,
          summary:
            typeof r.summary === "string"
              ? r.summary
              : typeof r.status === "string"
                ? r.status
                : typeof r.description === "string"
                  ? r.description
                  : undefined,
          score: typeof r.score === "number" ? r.score : undefined,
          severity:
            typeof r.severity === "string" || typeof r.severity === "number"
              ? r.severity
              : undefined,
          concerns: Array.isArray(r.concerns)
            ? r.concerns.filter((c): c is string => typeof c === "string")
            : undefined,
          hydration:
            typeof r.hydration === "string" || typeof r.hydration === "number"
              ? r.hydration
              : undefined,
          erythema:
            typeof r.erythema === "string" || typeof r.erythema === "number"
              ? r.erythema
              : undefined,
          pores:
            typeof r.pores === "string" || typeof r.pores === "number"
              ? r.pores
              : undefined,
        };
      }
    }

    const timelineRaw = s3dRaw.timeline_simulation ?? s3dRaw.timelineSimulation;
    let timelineSimulation: Skin3dPayload["timelineSimulation"];
    if (Array.isArray(timelineRaw)) {
      timelineSimulation = timelineRaw.filter(isRecord).map((t) => ({
        scenario: typeof t.scenario === "string" ? t.scenario : undefined,
        day: typeof t.day === "number" ? t.day : undefined,
        label: typeof t.label === "string" ? t.label : undefined,
        summary:
          typeof t.summary === "string"
            ? t.summary
            : typeof t.description === "string"
              ? t.description
              : undefined,
      }));
    } else if (isRecord(timelineRaw)) {
      timelineSimulation = timelineRaw;
    }

    next.skin3dPayload = {
      regions,
      timelineSimulation,
      actualDelta: (s3dRaw.actual_delta ??
        s3dRaw.actualDelta ??
        null) as Skin3dPayload["actualDelta"],
      simulationNotice:
        typeof s3dRaw.simulation_notice === "string"
          ? s3dRaw.simulation_notice
          : typeof s3dRaw.simulationNotice === "string"
            ? s3dRaw.simulationNotice
            : next.skin3dPayload?.simulationNotice,
    };
  }

  // revisit (백엔드 필드명 `revisit` + 원본 `revisit_summary` 모두 지원)
  if ("revisit" in raw || "revisit_summary" in raw || "revisitSummary" in raw) {
    const revRaw = raw.revisit ?? raw.revisit_summary ?? raw.revisitSummary;
    if (revRaw === null) {
      next.revisitSummary = null;
    } else if (typeof revRaw === "string") {
      next.revisitSummary = { summary: revRaw };
    } else if (isRecord(revRaw)) {
      next.revisitSummary = {
        summary:
          typeof revRaw.summary === "string"
            ? revRaw.summary
            : typeof revRaw.message === "string"
              ? revRaw.message
              : undefined,
        deltaSummary:
          typeof revRaw.delta_summary === "string"
            ? revRaw.delta_summary
            : typeof revRaw.deltaSummary === "string"
              ? revRaw.deltaSummary
              : undefined,
        improved: Array.isArray(revRaw.improved)
          ? revRaw.improved.filter((x): x is string => typeof x === "string")
          : undefined,
        worsened: Array.isArray(revRaw.worsened)
          ? revRaw.worsened.filter((x): x is string => typeof x === "string")
          : undefined,
        unchanged: Array.isArray(revRaw.unchanged)
          ? revRaw.unchanged.filter((x): x is string => typeof x === "string")
          : undefined,
      };
    }
  }

  // 백엔드 GET /api/face-scans/{id} 및 done 이벤트의 `bustStatus` + `models` 배열 매핑
  if ("bustStatus" in raw || Array.isArray(raw.models)) {
    const glbs: Partial<Record<BustScenarioKey, BustGlbEntry>> = {
      ...next.bust3d?.glbs,
    };
    if (Array.isArray(raw.models)) {
      for (const m of raw.models) {
        if (isRecord(m) && typeof m.scenario === "string") {
          if ((BUST_SCENARIOS as readonly string[]).includes(m.scenario)) {
            const sc = m.scenario as BustScenarioKey;
            const entry = parseGlbEntry(sc, m);
            if (entry) glbs[sc] = entry;
          }
        }
      }
    }
    const bustStatus =
      typeof raw.bustStatus === "string"
        ? raw.bustStatus
        : next.bust3d?.status ?? "ok";
    next.bust3d = {
      status: bustStatus,
      mode: next.bust3d?.mode,
      qualityGate: next.bust3d?.qualityGate,
      glbs,
    };
  }

  // 원본 bust_3d 객체 형식도 함께 지원
  const bustRaw = isRecord(raw.bust_3d)
    ? raw.bust_3d
    : isRecord(raw.bust3d)
      ? raw.bust3d
      : undefined;
  if (bustRaw) {
    const qgRaw = isRecord(bustRaw.quality_gate)
      ? bustRaw.quality_gate
      : isRecord(bustRaw.qualityGate)
        ? bustRaw.qualityGate
        : undefined;
    const glbsRaw = isRecord(bustRaw.glbs) ? bustRaw.glbs : {};
    const glbs: Partial<Record<BustScenarioKey, BustGlbEntry>> = {
      ...next.bust3d?.glbs,
    };
    for (const sc of BUST_SCENARIOS) {
      const entryRaw = glbsRaw[sc];
      if (isRecord(entryRaw)) {
        const entry = parseGlbEntry(sc, entryRaw);
        if (entry) glbs[sc] = entry;
      } else if (typeof entryRaw === "string") {
        glbs[sc] = { scenario: sc, url: entryRaw };
      }
    }
    next.bust3d = {
      status:
        typeof bustRaw.status === "string"
          ? bustRaw.status
          : next.bust3d?.status ?? "ready",
      mode: typeof bustRaw.mode === "string" ? bustRaw.mode : next.bust3d?.mode,
      qualityGate: qgRaw
        ? {
            status: typeof qgRaw.status === "string" ? qgRaw.status : "ok",
            warnings: Array.isArray(qgRaw.warnings)
              ? qgRaw.warnings.filter((w): w is string => typeof w === "string")
              : [],
          }
        : next.bust3d?.qualityGate,
      glbs,
    };
  }

  return next;
}

function parseGlbEntry(
  scenario: BustScenarioKey,
  raw: Record<string, unknown>,
): BustGlbEntry | null {
  const url =
    typeof raw.url === "string"
      ? raw.url
      : typeof raw.glbUrl === "string"
        ? raw.glbUrl
        : undefined;
  const glbBase64 =
    typeof raw.glb_base64 === "string"
      ? raw.glb_base64
      : typeof raw.glbBase64 === "string"
        ? raw.glbBase64
        : undefined;
  if (!url && !glbBase64) return null;
  return {
    scenario,
    url,
    glbBase64,
    day: typeof raw.day === "number" ? raw.day : undefined,
    sizeBytes:
      typeof raw.size_bytes === "number"
        ? raw.size_bytes
        : typeof raw.sizeBytes === "number"
          ? raw.sizeBytes
          : undefined,
    sha256: typeof raw.sha256 === "string" ? raw.sha256 : undefined,
  };
}
