"use client";

import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import dynamic from "next/dynamic";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ChatBubble } from "@/components/app/chat-bubble";
import { Chip } from "@/components/app/chip";
import { DotList } from "@/components/app/dot-list";
import { Icon } from "@/components/app/icon";
import { RequireLogin } from "@/components/app/require-login";
import {
  IngredientProfileDetailCard,
  ModelANoticesFooter,
  RevisitSummaryCard,
  Skin3dRegionsCard,
} from "@/components/consult/model-a-report-sections";
import { PhotoCaptureStep } from "@/components/consult/photo-capture-step";
import { Button } from "@/components/ui/button";
import {
  ACTIVITY_OPTIONS,
  CARE_TIME_OPTIONS,
  CHANGE_OPTIONS,
  type ConsultRequest,
  type ConsultView,
  DURATION_OPTIONS,
  type FollowUpRequest,
  KIND_OPTIONS,
  ONSET_OPTIONS,
  PRODUCT_OPTIONS,
  REGION_OPTIONS,
  SEVERITY_OPTIONS,
  TARGET_OPTIONS,
  labelOf,
  labelsOf,
  useCreateConsultation,
  useFollowUp,
  useLatestConsultation,
} from "@/lib/consult";
import {
  buildOrderedPhotos,
  type PhotoSlotKey,
  type ResizedPhoto,
} from "@/lib/image-resize";
import {
  type CaptureQuality,
  grantFaceScanConsent,
  type ModelAAnalysisResult,
  STAGE_STATUS_KO,
  streamFaceScanAnalysis,
} from "@/lib/model-a";
import { cn } from "@/lib/utils";
import { FaceMark, regionsOf } from "./face-mark";

const Bust3dViewer = dynamic(
  () => import("@/components/consult/bust-3d-viewer").then((m) => m.Bust3dViewer),
  { ssr: false },
);

const DEFAULT_NOTICE =
  "이 안내는 피부 상태 관찰과 일상 관리 참고용이며, 의학적 판단이나 개선 보장이 아니에요.";

type Option = { value: string | number | boolean; label: string };

type Step = {
  key: keyof ConsultRequest;
  question: string;
  options: Option[];
  multi?: boolean;
  /** 여러 개 고르는 질문에서 아무것도 안 골라도 되는지 */
  optional?: boolean;
};

const RED_FLAG_OPTIONS: Option[] = [
  { value: false, label: "그런 증상은 없어요" },
  { value: true, label: "있어요" },
];

// Figma "2-2 현재 피부 고민 및 상태 파악"의 질문 순서(고민 → 부위 → 시작·지속 → 위험 신호)에 생활환경·관리 제약을 이어 붙였다.
const STEPS: Step[] = [
  { key: "kind", question: "어떤 점이 가장 불편한가요?", options: KIND_OPTIONS },
  { key: "regions", question: "어디가 불편한가요?\n여러 곳을 골라도 돼요.", options: REGION_OPTIONS, multi: true },
  { key: "onset", question: "처음 생긴 때는 언제인가요?", options: ONSET_OPTIONS },
  { key: "duration", question: "지금까지 얼마나 이어지고 있나요?", options: DURATION_OPTIONS },
  { key: "severity", question: "지금 얼마나 불편한가요?", options: SEVERITY_OPTIONS },
  { key: "change", question: "처음과 비교하면 어떤가요?", options: CHANGE_OPTIONS },
  {
    key: "redFlag",
    question: "붉은 부위가 빠르게 퍼지거나\n열·오한, 심한 진물·고름이 있나요?",
    options: RED_FLAG_OPTIONS,
  },
  {
    key: "activities",
    question: "요즘 피부에 닿는 활동이 있나요?\n여러 개를 골라도 돼요.",
    options: ACTIVITY_OPTIONS,
    multi: true,
    optional: true,
  },
  { key: "careTime", question: "하루에 피부를 관리할 수 있는\n시간은 어느 정도인가요?", options: CARE_TIME_OPTIONS },
  {
    key: "products",
    question: "지금 쓸 수 있는 제품을 골라 주세요.",
    options: PRODUCT_OPTIONS,
    multi: true,
    optional: true,
  },
  { key: "targetDays", question: "언제까지 좋아지고 싶나요?", options: TARGET_OPTIONS },
];

type Answers = Partial<Record<keyof ConsultRequest, unknown>>;

/** 후속 상담에서 다시 묻는 것: 지금 가능한 관리 시간·제품·목표 기간 */
const FOLLOW_UP_KEYS: (keyof ConsultRequest)[] = ["careTime", "products", "targetDays"];
const FOLLOW_UP_STEPS = STEPS.filter((s) => FOLLOW_UP_KEYS.includes(s.key));

type Flow = "new" | "followup";

function answerLabel(step: Step, value: unknown) {
  if (step.multi) {
    const labels = step.options.filter((o) => (value as unknown[] | undefined)?.includes(o.value)).map((o) => o.label);
    return labels.length > 0 ? labels.join(", ") : "해당 없어요";
  }
  return step.options.find((o) => o.value === value)?.label ?? "";
}

/** C-01 문진(선택지) → 사진 촬영(Model A v5.3.0) → C-02 상담 내용 확인 → SSE 분석 → R-01 리포트 */
export function ConsultIntake() {
  return (
    <RequireLogin message="AI 피부 상담을 하려면 로그인이 필요해요.">
      {() => <Intake />}
    </RequireLogin>
  );
}

/** IA 재방문: "지난번과 달라진 점이 있나요?" */
const SINCE_OPTIONS = [
  { value: "same", label: "그대로예요, 지난 방법이 잘 맞아요" },
  { value: "constraints", label: "시간이나 쓸 수 있는 물품이 달라졌어요" },
  { value: "worse", label: "더 불편해졌어요" },
  { value: "new", label: "다른 고민이 생겼어요" },
] as const;
type Since = (typeof SINCE_OPTIONS)[number]["value"];

/** 리포트가 있는 이전 상담이 있으면 달라진 점부터 묻고, 없으면 바로 문진 */
function Intake() {
  const router = useRouter();
  const latest = useLatestConsultation();
  const [since, setSince] = useState<Since | null>(null);
  const [fresh, setFresh] = useState(false);

  if (latest.isPending) return <p className="px-4 py-8 type-body text-muted-foreground">불러오는 중…</p>;
  const previous = latest.data;
  if (!previous || since === "new" || fresh) return <Questionnaire flow="new" />;

  const date = previous.createdAt
    ? new Date(previous.createdAt).toLocaleDateString("ko-KR", { month: "long", day: "numeric" })
    : "";
  const ask = (
    <ChatBubble from="assistant">{`지난번 ${date} '${previous.title}' 상담 이후\n달라진 점이 있나요?`}</ChatBubble>
  );
  const picked = SINCE_OPTIONS.find((o) => o.value === since);

  if (since === "constraints") {
    return (
      <Questionnaire
        flow="followup"
        previous={previous}
        lead={
          <>
            {ask}
            <ChatBubble from="user">{picked!.label}</ChatBubble>
          </>
        }
      />
    );
  }

  return (
    <main data-chat className="flex flex-1 flex-col gap-5 px-4 pt-[25px] pb-8">
      {ask}
      {since === "worse" ? (
        <>
          <ChatBubble from="user">{picked!.label}</ChatBubble>
          <ChatBubble from="assistant">
            {"불편이 심해졌다면 먼저 의무대나 가까운\n의료기관에 상담해 주세요.\n지금 증상을 다시 알려 주시면 새로 살펴볼게요."}
          </ChatBubble>
          <div className="flex justify-end">
            <Button size="cta" className="w-[174px]" onClick={() => setFresh(true)}>
              증상 다시 알려주기
            </Button>
          </div>
        </>
      ) : (
        <div className="flex flex-col items-end gap-2" role="group" aria-label="달라진 점 고르기">
          {SINCE_OPTIONS.map((o) => (
            <button
              key={o.value}
              type="button"
              onClick={() => (o.value === "same" ? router.push(`/consult/${previous.id}`) : setSince(o.value))}
              className="pressable rounded-bubble rounded-tr-none border border-brand-strong bg-surface px-4 py-2.5 text-left type-body"
            >
              {o.label}
            </button>
          ))}
        </div>
      )}
    </main>
  );
}

type StreamUiState = {
  active: boolean;
  finished: boolean;
  statusKo: string;
  stepIndex: number;
  totalSteps: number;
  captureQuality: CaptureQuality | null;
  progressiveResult: ModelAAnalysisResult | null;
  error: string | null;
};

const INITIAL_STREAM_STATE: StreamUiState = {
  active: false,
  finished: false,
  statusKo: STAGE_STATUS_KO.vision_qc,
  stepIndex: 1,
  totalSteps: 6,
  captureQuality: null,
  progressiveResult: null,
  error: null,
};

function Questionnaire({ flow, previous, lead }: { flow: Flow; previous?: ConsultView; lead?: React.ReactNode }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const steps = flow === "followup" ? FOLLOW_UP_STEPS : STEPS;
  // 후속 상담은 이전 답(고민·증상)을 그대로 두고, 다시 묻는 질문에는 지난 답을 표시해 둔다.
  const [answers, setAnswers] = useState<Answers>(flow === "followup" && previous?.answers ? { ...previous.answers } : {});
  const [stepIndex, setStepIndex] = useState(0);
  /** C-02에서 고치려고 돌아온 질문 (답하면 다시 C-02로) */
  const [editing, setEditing] = useState<keyof ConsultRequest | null>(null);
  const [view, setView] = useState<"chat" | "photos" | "summary">("chat");
  /** 얼굴표시 화면에서 고른 부위 이름(좌측 이마·목 등). 비어 있으면 기존 6개 부위 칩으로 고른 것 */
  const [faceAreas, setFaceAreas] = useState<string[]>([]);
  /** "글로 설명할게요"를 눌러 부위를 대화로 고르기로 했는지 */
  const [regionsByChat, setRegionsByChat] = useState(false);
  /** Model A v5.3.0 사진 슬롯 (정면 / 좌 30° / 우 30°) */
  const [photos, setPhotos] = useState<Partial<Record<PhotoSlotKey, ResizedPhoto>>>({});
  /** 재촬영 권고 피드백 */
  const [retakeFeedback, setRetakeFeedback] = useState<CaptureQuality | null>(null);
  /** 분석이 끝난 상담 (단건 응답 시 솔루션 보러가기 시트) */
  const [ready, setReady] = useState<ConsultView | null>(null);
  /** SSE 스트리밍 상태 */
  const [streamState, setStreamState] = useState<StreamUiState>(INITIAL_STREAM_STATE);
  const abortRef = useRef<AbortController | null>(null);

  const create = useCreateConsultation();
  const followUp = useFollowUp(previous?.id ?? 0);
  const mutation = flow === "followup" ? followUp : create;
  const bottomRef = useRef<HTMLDivElement>(null);

  const current = editing ? steps.find((s) => s.key === editing)! : steps[stepIndex];
  const answered = steps.filter((s, i) => (editing ? s.key !== editing && s.key in answers : i < stepIndex));

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [stepIndex, editing, view]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  function syncConsultCache(consult?: ConsultView) {
    if (!consult?.id) return;
    queryClient.setQueryData(["consultation", consult.id], consult);
    void queryClient.invalidateQueries({ queryKey: ["consultation", "latest"] });
    void queryClient.invalidateQueries({ queryKey: ["conversations"] });
  }

  function submit(all: Answers) {
    const done = {
      onSuccess: (data: ConsultView) =>
        data.report ? setReady(data) : router.replace(`/consult/${data.id}`),
    };
    if (flow === "followup") {
      followUp.mutate(
        {
          careTime: all.careTime as FollowUpRequest["careTime"],
          products: (all.products as FollowUpRequest["products"]) ?? [],
          targetDays: (all.targetDays as number | undefined) ?? 0,
        },
        done,
      );
      return;
    }

    const baseBody = {
      kind: all.kind,
      regions: all.regions,
      onset: all.onset,
      duration: all.duration,
      severity: all.severity,
      change: all.change,
      redFlag: all.redFlag === true,
      activities: (all.activities as unknown[] | undefined) ?? [],
      careTime: all.careTime,
      products: (all.products as unknown[] | undefined) ?? [],
      targetDays: (all.targetDays as number | undefined) ?? 0,
    } as ConsultRequest;

    const orderedPhotos = buildOrderedPhotos(photos);

    // 위험 신호가 있거나 사진을 첨부하지 않은 경우 기존 단건 문진 API(POST /api/consultations)만 호출
    if (baseBody.redFlag || orderedPhotos.length === 0) {
      create.mutate(baseBody, done);
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setStreamState({
      active: true,
      finished: false,
      statusKo: "문진 상담 내용을 먼저 정리하고 있어요...",
      stepIndex: 1,
      totalSteps: 6,
      captureQuality: null,
      progressiveResult: null,
      error: null,
    });

    void (async () => {
      try {
        // 1) 스캔 동의 1회 보장 (POST /api/face-scans/consent -> 204)
        await grantFaceScanConsent();

        // 2) 문진 상담 생성하여 연결할 consultationId 확보 (POST /api/consultations)
        const createdConsult = await create.mutateAsync(baseBody);
        if (controller.signal.aborted) return;

        setStreamState((prev) => ({
          ...prev,
          statusKo: STAGE_STATUS_KO.vision_qc,
          progressiveResult: {
            consultationId: createdConsult.id,
            consult: createdConsult,
          },
        }));

        // 3) 얼굴 스캔 SSE 스트리밍 실행 (POST /api/face-scans: photos + consultationId)
        await streamFaceScanAnalysis(
          {
            photos: orderedPhotos,
            consultationId: createdConsult.id,
            photoMode: orderedPhotos.length >= 3 ? "3-view" : "1-view",
          },
          {
            onStage: ({ statusKo, stepIndex: idx, totalSteps }) => {
              setStreamState((prev) => ({
                ...prev,
                statusKo,
                stepIndex: idx,
                totalSteps,
              }));
            },
            onVisionReady: (cq) => {
              setStreamState((prev) => ({ ...prev, captureQuality: cq }));
            },
            onReportReady: (partial) => {
              setStreamState((prev) => ({
                ...prev,
                progressiveResult: {
                  ...prev.progressiveResult,
                  ...partial,
                  consultationId: createdConsult.id,
                  consult: createdConsult,
                },
              }));
            },
            onGlbReady: (_scenario, _entry, bust3d) => {
              setStreamState((prev) => ({
                ...prev,
                progressiveResult: {
                  ...prev.progressiveResult,
                  bust3d,
                },
              }));
            },
            onFinal: (finalResult) => {
              syncConsultCache(createdConsult);
              setStreamState((prev) => ({
                ...prev,
                active: false,
                finished: true,
                progressiveResult: {
                  ...prev.progressiveResult,
                  ...finalResult,
                  consultationId: createdConsult.id,
                  consult: createdConsult,
                },
              }));
            },
            onError: (msg) => {
              setStreamState((prev) => ({
                ...prev,
                active: false,
                error: msg,
              }));
            },
          },
          controller.signal,
        );
      } catch (e) {
        if (controller.signal.aborted) return;
        setStreamState((prev) => ({
          ...prev,
          active: false,
          error: (e as Error).message || "분석을 시작하지 못했어요. 잠시 후 다시 시도해 주세요.",
        }));
      }
    })();
  }

  function handleRetakePhotos(feedback?: CaptureQuality | null) {
    abortRef.current?.abort();
    setRetakeFeedback(feedback ?? streamState.captureQuality);
    setStreamState(INITIAL_STREAM_STATE);
    setView("photos");
  }

  function answer(value: unknown) {
    const next = { ...answers, [current.key]: value };
    setAnswers(next);
    // 위험 신호가 있으면 더 묻지 않고 바로 의료진 안내로 끝낸다.
    if (current.key === "redFlag" && value === true) {
      submit(next);
      return;
    }
    if (editing) {
      setEditing(null);
      setView("summary");
    } else if (stepIndex + 1 < steps.length) {
      setStepIndex(stepIndex + 1);
    } else if (flow === "new") {
      setView("photos");
    } else {
      setView("summary");
    }
  }

  function edit(key: keyof ConsultRequest) {
    setEditing(key);
    setView("chat");
  }

  /** 지난 답 말풍선: 부위는 얼굴표시에서 고른 이름 그대로 */
  function answeredLabel(step: Step) {
    return step.key === "regions" && faceAreas.length > 0 ? faceAreas.join(", ") : answerLabel(step, answers[step.key]);
  }

  if (ready) return <SolutionReady consult={ready} onOpen={() => router.replace(`/consult/${ready.id}`)} />;

  if (mutation.isPending && !streamState.active) {
    return <Analyzing referral={answers.redFlag === true} followUp={flow === "followup"} />;
  }

  if (mutation.isError || streamState.error) {
    const errorMessage = streamState.error ?? mutation.error?.message ?? "분석 중 오류가 발생했어요.";
    return (
      <main className="flex flex-1 flex-col items-start gap-3 px-4 py-8">
        <p role="alert" className="type-body text-destructive">{errorMessage}</p>
        <div className="flex gap-2">
          <Button
            variant="secondary"
            size="cta"
            onClick={() => {
              mutation.reset();
              setStreamState(INITIAL_STREAM_STATE);
              setView("summary");
            }}
          >
            내용 다시 보기
          </Button>
          <Button size="cta" onClick={() => submit(answers)}>다시 분석하기</Button>
        </div>
      </main>
    );
  }

  if (streamState.active || streamState.finished) {
    return (
      <StreamingAnalysisView
        state={streamState}
        onRetake={() => handleRetakePhotos(streamState.captureQuality)}
        onOpenConsult={(id) => router.replace(`/consult/${id}`)}
      />
    );
  }

  if (view === "photos") {
    return (
      <main className="flex flex-1 flex-col gap-5 px-4 pt-6 pb-8">
        <ChatBubble from="assistant">
          {"마지막으로 피부 사진을 올려 주시면\n개인화 3D 두상과 부위별 광학 분석을 함께 준비해요."}
        </ChatBubble>
        <PhotoCaptureStep
          photos={photos}
          onChange={(next) => {
            setRetakeFeedback(null);
            setPhotos(next);
          }}
          qualityFeedback={retakeFeedback}
          onConfirm={() => {
            setRetakeFeedback(null);
            setView("summary");
          }}
          onSkip={() => {
            setPhotos({});
            setRetakeFeedback(null);
            setView("summary");
          }}
        />
      </main>
    );
  }

  if (view === "summary") {
    const orderedPhotos = buildOrderedPhotos(photos);
    return (
      <Summary
        answers={answers}
        photoCount={orderedPhotos.length}
        regionNames={faceAreas.length > 0 ? faceAreas : undefined}
        editable={flow === "followup" ? FOLLOW_UP_KEYS : undefined}
        onEdit={edit}
        onEditPhotos={flow === "new" ? () => setView("photos") : undefined}
        // 처음 질문부터 다시 묻되, 고른 답은 표시해 둔다.
        onRestart={() => {
          setEditing(null);
          setStepIndex(0);
          setRegionsByChat(false);
          setView("chat");
        }}
        onConfirm={() => submit(answers)}
      />
    );
  }

  // Figma 2-2 얼굴표시: 부위 질문은 아바타 화면에서 고른다("글로 설명할게요"면 아래 대화로).
  if (current.key === "regions" && !regionsByChat) {
    return (
      <FaceMark
        initial={faceAreas}
        onDone={(labels) => {
          setFaceAreas(labels);
          answer(regionsOf(labels));
        }}
        onText={() => {
          setFaceAreas([]);
          setRegionsByChat(true);
        }}
      />
    );
  }

  return (
    <main data-chat className="flex flex-1 flex-col gap-5 px-4 pt-[25px] pb-8">
      {lead}
      <ChatBubble from="assistant">
        {flow === "followup"
          ? "고민과 증상은 지난번 그대로 두고,\n지금 가능한 관리 방법만 다시 여쭤볼게요."
          : "지금 불편한 점을 몇 가지 여쭤볼게요.\n답을 고르면 바로 다음 질문으로 넘어가요."}
      </ChatBubble>
      {answered.map((step) => (
        <div key={step.key} className="flex flex-col gap-3">
          <ChatBubble from="assistant">{step.question}</ChatBubble>
          <ChatBubble from="user">{answeredLabel(step)}</ChatBubble>
        </div>
      ))}
      <div className="flex flex-col gap-3">
        <ChatBubble from="assistant">{current.question}</ChatBubble>
        <Choices key={current.key} step={current} initial={answers[current.key]} onAnswer={answer} />
      </div>
      <div ref={bottomRef} />
    </main>
  );
}

/**
 * 명세서 3장 SSE 스트리밍 수신 및 화면 단계별 점진적 갱신 뷰:
 * - stage: 실시간 status_ko + 진행률 바
 * - vision_ready: capture_quality.retake_recommended === true 시 선안내 및 재촬영 버튼
 * - report_ready: 3D GLB 완성 대기 없이 리포트·부위별 상태·성분 프로필·재방문 요약 즉시 렌더링
 * - glb_ready: 시나리오별 GLB 수신 즉시 탭 활성화 및 3D 뷰어 로드
 * - final: 로딩 종료 및 상세 리포트 이동 버튼 확정
 */
function StreamingAnalysisView({
  state,
  onRetake,
  onOpenConsult,
}: {
  state: StreamUiState;
  onRetake: () => void;
  onOpenConsult: (id: number) => void;
}) {
  const result = state.progressiveResult;
  const csr = result?.causeSolutionReport;
  const ip = result?.ingredientProfile;
  const hasReportContent = Boolean(
    csr || ip || result?.skin3dPayload || result?.revisitSummary || result?.bust3d,
  );
  const progressPercent = Math.min(
    100,
    Math.max(12, Math.round((state.stepIndex / Math.max(1, state.totalSteps)) * 100)),
  );
  const consultationId = result?.consultationId ?? result?.consult?.id;

  return (
    <main className="flex flex-1 flex-col gap-4 px-4 pt-6 pb-10" aria-live="polite">
      {/* 아직 report_ready 도착 전: Figma "(사진분석)" 프레임(node-id=171-1730)과 동일한 로딩 화면 */}
      {!hasReportContent && state.active ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 py-16 text-center">
          <Image
            src="/images/consult-character.png"
            alt=""
            width={122}
            height={130}
            className="animate-pulse"
          />
          <h2 className="mt-2 type-section">피부 상태를 분석하고 있어요</h2>
          <p className="type-body text-muted-foreground">{state.statusKo}</p>
          <div className="mt-5 h-1.5 w-[240px] overflow-hidden rounded-full bg-[#E8EAE8]">
            <div
              className="h-full rounded-full bg-brand transition-all duration-300"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        </div>
      ) : (
        /* report_ready 이후 3D 생성 진행 중일 때의 상단 슬림 상태 바 */
        state.active && (
          <section className="flex flex-col gap-2 rounded-[18px] bg-[#F4F5F4] px-4 py-3.5">
            <div className="flex items-center justify-between gap-2">
              <p className="type-caption font-semibold text-foreground">{state.statusKo}</p>
              <span className="shrink-0 type-caption text-muted-foreground">
                {state.stepIndex}/{state.totalSteps}
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface">
              <div
                className="h-full rounded-full bg-brand transition-all duration-300"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </section>
        )
      )}

      {/* 2.2 촬영 품질 게이트: retake_recommended === true 선안내 및 재촬영 버튼 */}
      {state.captureQuality?.retakeRecommended && (
        <section
          role="alert"
          className="flex flex-col gap-2.5 rounded-[20px] bg-[#FFF5F5] px-5 py-4"
        >
          <p className="flex items-center gap-1.5 type-body-strong text-caution">
            <AlertTriangle className="size-4 shrink-0" />
            사진 품질 확인이 필요해요
          </p>
          {state.captureQuality.issues.length > 0 && (
            <ul className="list-disc pl-4 type-caption text-foreground">
              {state.captureQuality.issues.map((issue, idx) => (
                <li key={idx}>{issue}</li>
              ))}
            </ul>
          )}
          <button
            type="button"
            onClick={onRetake}
            className="mt-1 flex h-[46px] w-full items-center justify-center rounded-full bg-surface type-body font-semibold text-foreground shadow-xs pressable"
          >
            다시 촬영하기
          </button>
        </section>
      )}

      {/* 5. glb_ready & 3D 뷰어 (unavailable이 아니면 스트리밍 중에도 슬롯 선노출) */}
      {(result?.bust3d || (hasReportContent && state.active)) &&
        result?.bust3d?.status !== "unavailable" && (
          <Bust3dViewer bust3d={result?.bust3d} isStreaming={state.active} />
        )}

      {/* 6.4 refer_to_clinician === true 시 눈에 띄는 위치 표기 */}
      {csr?.referToClinician && (
        <section role="alert" className="rounded-panel bg-brand px-5 py-4 type-body-strong">
          {csr.referralNotice ??
            "일부 항목은 전문가 확인이 권장돼요. 가까운 의무대나 의료기관에 상담해 주세요."}
        </section>
      )}

      {/* 4. report_ready 즉시 렌더링 섹션들 */}
      <RevisitSummaryCard revisit={result?.revisitSummary} />

      {csr && (
        <section
          aria-label="원인 및 솔루션 리포트"
          className="flex flex-col gap-3 rounded-panel border border-border bg-secondary px-5 py-5"
        >
          <h2 className="type-body-strong">원인 · 솔루션 리포트</h2>
          {csr.summary && <p className="type-body text-foreground">{csr.summary}</p>}
          {csr.pairs.map((pair, idx) => (
            <div
              key={idx}
              className="flex flex-col gap-1.5 rounded-[14px] border border-border bg-surface px-4 py-3.5"
            >
              {pair.cause && (
                <p className="type-caption text-muted-foreground">원인: {pair.cause}</p>
              )}
              {pair.solution && <p className="type-body">{pair.solution}</p>}
            </div>
          ))}
        </section>
      )}

      <Skin3dRegionsCard skin3d={result?.skin3dPayload} />

      {ip && (ip.recommended.length > 0 || ip.caution.length > 0) && (
        <section
          aria-label="추천 및 주의 성분"
          className="flex flex-col gap-3 rounded-panel border border-border bg-secondary px-5 py-4"
        >
          {ip.recommended.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <h3 className="type-body-strong">추천 성분</h3>
              <div className="flex flex-wrap gap-1.5">
                {ip.recommended.map((g, idx) => (
                  <Chip key={g.key ?? g.labelKo ?? idx} variant="brand">
                    {g.labelKo ?? g.key}
                  </Chip>
                ))}
              </div>
            </div>
          )}
          {ip.caution.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <h3 className="type-body-strong text-caution">주의 성분</h3>
              <div className="flex flex-wrap gap-1.5">
                {ip.caution.map((g, idx) => (
                  <Chip key={g.key ?? g.labelKo ?? idx} variant="outline">
                    {g.labelKo ?? g.key}
                  </Chip>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      <IngredientProfileDetailCard profile={ip} />

      {/* 1.4 하단 필수 안내 문구 */}
      {hasReportContent && (
        <ModelANoticesFooter
          reportNotice={csr?.notice}
          simulationNotice={result?.skin3dPayload?.simulationNotice}
          defaultNotice={DEFAULT_NOTICE}
        />
      )}

      {state.finished && consultationId != null && (
        <Button size="cta" className="mt-2 w-full" onClick={() => onOpenConsult(consultationId)}>
          맞춤 루틴 · 추천 제품까지 전체 보기
        </Button>
      )}
    </main>
  );
}

function Choices({ step, initial, onAnswer }: { step: Step; initial: unknown; onAnswer: (value: unknown) => void }) {
  const [picked, setPicked] = useState<unknown[]>(step.multi ? ((initial as unknown[] | undefined) ?? []) : []);
  const chip = (active: boolean) =>
    cn(
      "pressable rounded-bubble rounded-tr-none border px-4 py-2.5 text-left type-body",
      active ? "border-brand-strong bg-brand" : "border-brand-strong bg-surface",
    );

  if (!step.multi) {
    return (
      <div className="flex flex-col items-end gap-2" role="group" aria-label="답 고르기">
        {step.options.map((o) => (
          <button key={String(o.value)} type="button" onClick={() => onAnswer(o.value)} className={chip(initial === o.value)}>
            {o.label}
          </button>
        ))}
      </div>
    );
  }
  return (
    <div className="flex flex-col items-end gap-2" role="group" aria-label="답 고르기 (여러 개)">
      <div className="flex flex-wrap justify-end gap-2">
        {step.options.map((o) => {
          const active = picked.includes(o.value);
          return (
            <button
              key={String(o.value)}
              type="button"
              aria-pressed={active}
              onClick={() => setPicked((p) => (active ? p.filter((v) => v !== o.value) : [...p, o.value]))}
              className={chip(active)}
            >
              {o.label}
            </button>
          );
        })}
      </div>
      <Button
        size="cta"
        className="mt-1 w-[174px]"
        disabled={!step.optional && picked.length === 0}
        onClick={() => onAnswer(picked)}
      >
        {picked.length === 0 && step.optional ? "해당 없어요" : "다음"}
      </Button>
    </div>
  );
}

/** Figma "2-2-3 상담 내용 확인 및 수정"(420:1933) */
function Summary({
  answers,
  photoCount,
  regionNames,
  editable,
  onEdit,
  onEditPhotos,
  onRestart,
  onConfirm,
}: {
  answers: Answers;
  photoCount: number;
  /** 얼굴표시에서 고른 부위 이름 (있으면 6개 부위 대신 보여 준다) */
  regionNames?: string[];
  /** 고칠 수 있는 항목 (없으면 전부). 후속 상담은 관리 시간·제품·목표만 */
  editable?: (keyof ConsultRequest)[];
  onEdit: (key: keyof ConsultRequest) => void;
  onEditPhotos?: () => void;
  onRestart: () => void;
  onConfirm: () => void;
}) {
  const a = answers as Partial<ConsultRequest>;
  const activities = labelsOf(ACTIVITY_OPTIONS, a.activities);
  const products = labelsOf(PRODUCT_OPTIONS, a.products);
  const rows: { label: string; value: string[]; key: keyof ConsultRequest }[] = [
    { label: "발생 • 지속", value: [labelOf(ONSET_OPTIONS, a.onset), labelOf(DURATION_OPTIONS, a.duration)], key: "onset" },
    { label: "요즘 활동", value: activities.length > 0 ? activities : ["해당 없음"], key: "activities" },
    { label: "관리 가능 시간", value: [labelOf(CARE_TIME_OPTIONS, a.careTime)], key: "careTime" },
    { label: "사용 가능한 제품", value: products.length > 0 ? products : ["없음"], key: "products" },
    { label: "목표", value: [labelOf(TARGET_OPTIONS, a.targetDays)], key: "targetDays" },
  ];

  return (
    <main className="flex flex-1 flex-col px-4 pt-10 pb-8">
      <h2 className="type-title">이렇게 정리했어요</h2>
      <p className="mt-2 type-body text-muted-foreground">다른 내용이 있다면 수정해주세요.</p>
      <div className="relative mt-[50px]">
        <Image
          src="/images/consult-character.png"
          alt=""
          width={122}
          height={130}
          className="absolute -top-[86px] right-0"
        />
        <section className="relative flex flex-col gap-6 rounded-panel border border-border bg-secondary px-7 py-7">
          <div className="flex flex-col gap-1.5">
            <p className="type-body-strong">
              <DotList items={[(regionNames ?? labelsOf(REGION_OPTIONS, a.regions)).join("·"), labelOf(KIND_OPTIONS, a.kind)]} />
            </p>
            <p className="type-label text-muted-foreground">
              <DotList items={[labelOf(SEVERITY_OPTIONS, a.severity), labelOf(CHANGE_OPTIONS, a.change)]} />
            </p>
            {(!editable || editable.includes("kind")) && (
              <button type="button" onClick={() => onEdit("kind")} className="w-fit type-caption text-subtle-foreground underline">
                수정하기
              </button>
            )}
          </div>
          <dl className="flex flex-col gap-5">
            {rows.map((row) => (
              <div key={row.label} className="flex items-end justify-between gap-3">
                <div className="flex flex-col gap-1">
                  <dt className="type-label text-muted-foreground">{row.label}</dt>
                  <dd className="type-body-strong">
                    <DotList items={row.value.filter(Boolean)} />
                  </dd>
                </div>
                {(!editable || editable.includes(row.key)) && (
                  <button
                    type="button"
                    aria-label={`${row.label} 고치기`}
                    onClick={() => onEdit(row.key)}
                    className="flex size-8 shrink-0 items-center justify-center"
                  >
                    <Icon name="edit" />
                  </button>
                )}
              </div>
            ))}
            {onEditPhotos && (
              <div className="flex items-end justify-between gap-3">
                <div className="flex flex-col gap-1">
                  <dt className="type-label text-muted-foreground">피부 사진 (3D 분석)</dt>
                  <dd className="type-body-strong">
                    {photoCount === 3
                      ? "정밀 3장 (정면·좌·우)"
                      : photoCount === 1
                        ? "정면 1장"
                        : "미첨부 (문진만 분석)"}
                  </dd>
                </div>
                <button
                  type="button"
                  aria-label="피부 사진 고치기"
                  onClick={onEditPhotos}
                  className="flex size-8 shrink-0 items-center justify-center"
                >
                  <Icon name="edit" />
                </button>
              </div>
            )}
          </dl>
        </section>
      </div>
      <div className="mt-auto grid grid-cols-2 gap-[21px] pt-8">
        <Button variant="secondary" size="cta" onClick={onRestart}>
          대화 내용 수정
        </Button>
        <Button size="cta" onClick={onConfirm}>
          확인했어요
        </Button>
      </div>
    </main>
  );
}

/**
 * Figma "솔루션 보러가기": 아래 시트(손잡이) · 얼굴 + 확인 표시 · "지금 할 수 있는 관리법을 준비했어요" · 요약 칩 · 버튼.
 */
function SolutionReady({ consult, onOpen }: { consult: ConsultView; onOpen: () => void }) {
  const report = consult.report;
  const routine = report?.routine;
  const chips = [
    `관리 방법 ${(report?.pairs ?? []).length}가지`,
    routine ? ((routine.targetDays ?? 0) > 0 ? `${routine.targetDays}일 루틴` : "매일 루틴") : null,
    (report?.recommendedIngredients ?? []).length > 0 ? `추천 성분 ${(report?.recommendedIngredients ?? []).length}개` : null,
  ].filter((c): c is string => c !== null).slice(0, 2);
  return (
    <main className="flex flex-1 flex-col justify-end">
      <section
        aria-label="솔루션 준비 완료"
        className="flex flex-col gap-4 rounded-t-[24px] border border-b-0 border-border bg-surface px-6 pt-3 pb-8 shadow-[0_-4px_16px_rgba(0,0,0,0.06)]"
      >
        <span aria-hidden className="mx-auto h-1 w-10 rounded-full bg-border" />
        <div className="relative mt-3 w-fit">
          <Image src="/images/consult-face.png" alt="" width={64} height={70} />
          <Icon name="check-circle" className="absolute -right-2 bottom-0" />
        </div>
        <h2 className="type-title">
          지금 할 수 있는 관리법을
          <br />
          준비했어요
        </h2>
        <p className="type-caption text-muted-foreground">
          피부 상태와 오늘의 상황에 맞춘
          <br />
          관리법을 정리했어요.
        </p>
        <div className="flex flex-wrap gap-1.5">
          {chips.map((c) => (
            <span key={c} className="rounded-[11px] border border-border bg-secondary px-3 py-0.5 type-caption">
              {c}
            </span>
          ))}
        </div>
        <Button size="cta" className="mt-4 w-full" onClick={onOpen}>
          솔루션 보러가기
        </Button>
      </section>
    </main>
  );
}

function Analyzing({ referral, followUp }: { referral: boolean; followUp?: boolean }) {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-4 px-4 py-16 text-center" aria-live="polite">
      <Image src="/images/consult-character.png" alt="" width={122} height={130} className="animate-pulse" />
      <p className="type-section">
        {referral ? "안내를 준비하고 있어요" : followUp ? "지금 상황에 맞는 루틴을 만들고 있어요" : "피부 상태를 분석하고 있어요"}
      </p>
      {followUp && <p className="type-body text-muted-foreground">지난 분석을 바탕으로 루틴만 다시 만들어요.<br />처음에는 30초 정도 걸릴 수 있어요.</p>}
      {!referral && !followUp && (
        <p className="type-body text-muted-foreground">
          원인과 관리 방법, 루틴을 함께 만들고 있어요.
          <br />
          처음에는 1분 정도 걸릴 수 있어요.
        </p>
      )}
    </main>
  );
}
