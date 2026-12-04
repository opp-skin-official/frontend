"use client";

import { CheckCircle2 } from "lucide-react";
import { REGION_OPTIONS, labelOf } from "@/lib/consult";
import type {
  IngredientProfilePayload,
  RevisitSummaryPayload,
  Skin3dPayload,
  SkinRegionKey,
} from "@/lib/model-a";

/**
 * 4.1 revisit_summary — Figma "표시확인 / 결과비교 3D" 파스텔 라임 캡슐 배지 & 화이트 카드 스타일
 */
export function RevisitSummaryCard({ revisit }: { revisit?: RevisitSummaryPayload | null }) {
  if (!revisit) return null;
  const hasContent =
    Boolean(revisit.summary || revisit.deltaSummary) ||
    (revisit.improved?.length ?? 0) > 0 ||
    (revisit.worsened?.length ?? 0) > 0 ||
    (revisit.unchanged?.length ?? 0) > 0;
  if (!hasContent) return null;

  return (
    <section
      aria-label="재방문 변화 요약"
      className="flex flex-col gap-3 rounded-[22px] bg-[#F4F5F4] p-4"
    >
      <div className="flex items-center justify-between">
        <span className="rounded-full bg-brand px-3 py-1 type-caption font-semibold text-foreground">
          이전 기록 비교
        </span>
      </div>

      <div className="flex flex-col gap-2.5 rounded-[16px] bg-surface px-4 py-3.5">
        {(revisit.summary ?? revisit.deltaSummary) && (
          <p className="type-body-strong text-foreground">
            {revisit.summary ?? revisit.deltaSummary}
          </p>
        )}
        {(revisit.improved?.length ?? 0) > 0 && (
          <div className="flex items-start gap-2 pt-0.5 type-caption text-foreground">
            <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-brand-strong" />
            <span>
              <span className="font-semibold">좋아진 점 · </span>
              {revisit.improved!.join(", ")}
            </span>
          </div>
        )}
        {(revisit.worsened?.length ?? 0) > 0 && (
          <p className="type-caption text-caution">
            <span className="font-semibold">집중 관리 필요 · </span>
            {revisit.worsened!.join(", ")}
          </p>
        )}
        {(revisit.unchanged?.length ?? 0) > 0 && (
          <p className="type-caption text-muted-foreground">
            <span className="font-semibold">유지 중 · </span>
            {revisit.unchanged!.join(", ")}
          </p>
        )}
      </div>
    </section>
  );
}

/**
 * 4.1 skin3d_payload — Figma "3-2 바우만 결과" 수평 파스텔 라임 게이지 카드 & KEY POINT 스타일 반영
 */
export function Skin3dRegionsCard({ skin3d }: { skin3d?: Skin3dPayload | null }) {
  if (!skin3d) return null;
  const entries = Object.entries(skin3d.regions ?? {}) as [
    SkinRegionKey,
    NonNullable<Skin3dPayload["regions"][SkinRegionKey]>,
  ][];
  const timelineList = Array.isArray(skin3d.timelineSimulation) ? skin3d.timelineSimulation : [];

  if (entries.length === 0 && timelineList.length === 0 && !skin3d.actualDelta) {
    return null;
  }

  return (
    <section
      aria-label="부위별 피부 광학 상태"
      className="flex flex-col gap-3 rounded-[22px] bg-[#F4F5F4] p-4"
    >
      <div className="flex items-baseline justify-between px-1">
        <h2 className="type-body-strong">부위별 3D 피부 분석</h2>
        {typeof skin3d.actualDelta === "string" && skin3d.actualDelta && (
          <span className="type-caption text-muted-foreground">{skin3d.actualDelta}</span>
        )}
      </div>

      {entries.length > 0 && (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {entries.map(([key, info]) => {
            const regionLabel = labelOf(REGION_OPTIONS, key) || key;
            const pct = info.score != null ? Math.min(100, Math.max(10, info.score)) : null;
            return (
              <div
                key={key}
                className="flex flex-col gap-2 rounded-[16px] bg-surface px-4 py-3.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="type-body-strong">{regionLabel}</span>
                  {info.score != null && (
                    <span className="type-caption font-semibold text-foreground">{info.score}점</span>
                  )}
                </div>

                {/* Figma 바우만 결과 스타일: 얇은 수평 파스텔 라임 상태 바 */}
                {pct != null && (
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#ECEEEC]">
                    <div
                      className="h-full rounded-full bg-[#C6E693]"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                )}

                {info.summary && (
                  <p className="type-caption text-muted-foreground">{info.summary}</p>
                )}

                {(info.concerns?.length ?? 0) > 0 && (
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {info.concerns!.map((c) => (
                      <span
                        key={c}
                        className="rounded-full bg-[#F4F5F4] px-2.5 py-0.5 type-caption text-muted-foreground"
                      >
                        {c}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Figma KEY POINT 카드 스타일 */}
      {timelineList.length > 0 && (
        <div className="flex flex-col gap-2 rounded-[16px] bg-surface px-4 py-4">
          <h3 className="type-label font-semibold text-foreground">SIMULATION POINT</h3>
          <ul className="flex flex-col gap-2">
            {timelineList.map((item, idx) => (
              <li key={idx} className="flex flex-col gap-0.5 border-b border-[#F1F1F1] pb-2 last:border-b-0 last:pb-0 type-caption">
                <span className="font-semibold text-foreground">
                  {item.label ?? (item.day != null ? `${item.day}일 후` : item.scenario ?? "시나리오")}
                </span>
                <span className="text-muted-foreground">{item.summary}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/**
 * 4.1 ingredient_profile 확장 — Figma 라운드 풀-필 칩 & 화이트 구분선 카드 스타일
 */
export function IngredientProfileDetailCard({
  profile,
}: {
  profile?: IngredientProfilePayload | null;
}) {
  if (!profile) return null;
  const regionalEntries = Object.entries(profile.regionalSplit ?? {}).filter(
    ([, items]) => items.length > 0,
  );
  const alerts = profile.conflictAlerts ?? [];

  if (regionalEntries.length === 0 && alerts.length === 0) return null;

  return (
    <section
      aria-label="성분 조합 및 부위별 가이드"
      className="flex flex-col gap-3 rounded-[22px] bg-[#F4F5F4] p-4"
    >
      <h2 className="px-1 type-body-strong">부위별 성분 가이드</h2>

      {regionalEntries.length > 0 && (
        <div className="flex flex-col gap-2.5 rounded-[16px] bg-surface px-4 py-3.5">
          {regionalEntries.map(([region, items]) => {
            const regionLabel =
              labelOf(REGION_OPTIONS, region as Parameters<typeof labelOf>[1]) || region;
            return (
              <div
                key={region}
                className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F1F1F1] pb-2.5 last:border-b-0 last:pb-0"
              >
                <span className="type-caption font-medium text-muted-foreground">
                  {regionLabel}
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {items.map((ing) => (
                    <span
                      key={ing}
                      className="rounded-full bg-brand/65 px-3 py-0.5 type-caption font-medium text-foreground"
                    >
                      {ing}
                    </span>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {alerts.length > 0 && (
        <div className="flex flex-col gap-2">
          {alerts.map((alert, i) => (
            <div
              key={i}
              className="rounded-[16px] bg-surface px-4 py-3.5 type-caption"
            >
              {alert.ingredients && alert.ingredients.length > 0 && (
                <p className="mb-1 font-semibold text-caution">
                  함께 쓰지 마세요 · {alert.ingredients.join(" + ")}
                </p>
              )}
              <p className="text-muted-foreground">{alert.message}</p>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/**
 * 명세서 1.4 보안·표기 원칙:
 * cause_solution_report.notice 및 skin3d_payload.simulation_notice 안내 문구는 화면 하단에 반드시 함께 표기한다.
 */
export function ModelANoticesFooter({
  reportNotice,
  simulationNotice,
  defaultNotice,
}: {
  reportNotice?: string;
  simulationNotice?: string;
  defaultNotice: string;
}) {
  return (
    <div className="flex flex-col gap-1.5 px-1 pt-2 type-caption text-subtle-foreground">
      <p>{reportNotice ?? defaultNotice}</p>
      {simulationNotice && <p>{simulationNotice}</p>}
    </div>
  );
}
