"use client";

import { RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { RGBELoader } from "three/examples/jsm/loaders/RGBELoader.js";
import {
  BUST_SCENARIO_META,
  BUST_SCENARIOS,
  type Bust3dPayload,
  type BustScenarioKey,
  prepareGlbUrlForLoader,
} from "@/lib/model-a";
import { cn } from "@/lib/utils";

const HDR_PATH = process.env.NEXT_PUBLIC_STUDIO_HDR_PATH ?? "/assets/studio_v10.hdr";

// 명세서 5.1 카메라 위치·타깃 필수 파라미터
const INITIAL_TARGET: [number, number, number] = [0, -0.0127, -0.05];
const INITIAL_CAMERA_POS: [number, number, number] = [0, -0.0127, 1.056];

type Props = {
  bust3d?: Bust3dPayload | null;
  /** 스트리밍 중 아직 GLB가 생성되는 단계인지 여부 */
  isStreaming?: boolean;
  /** 카드 좌하단 표시 날짜 (선택) */
  dateLabel?: string;
  className?: string;
};

/**
 * 명세서 5장 V33 3D 두상 GLB 뷰어 + Figma "내 얼굴 기록 3D / 결과비교 3D" 디자인 적용
 * - 화이트 → 파스텔 라임 그라데이션 3D 스테이지 카드 + 소프트 그레이 외곽 컨테이너
 * - 풀-필(pill) 파스텔 라임 시나리오 탭
 * - 단일 WebGL 컨텍스트 유지, 불투명 메시에만 castShadow = true, 완벽한 GPU 메모리 dispose()
 */
export function Bust3dViewer({ bust3d, isStreaming = false, dateLabel, className }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const resetViewRef = useRef<(() => void) | null>(null);
  const loadGlbRef = useRef<((url: string) => void) | null>(null);

  const [userPickedScenario, setUserPickedScenario] = useState<BustScenarioKey | null>(null);
  const [modelLoading, setModelLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const glbs = bust3d?.glbs;
  const availableScenarios = BUST_SCENARIOS.filter((sc) =>
    Boolean(glbs?.[sc]?.url || glbs?.[sc]?.glbBase64),
  );

  // 명세서 6.2: current가 도착하는 즉시(수동 선택 전이면) 기본 선택 탭으로 표시
  const selectedScenario: BustScenarioKey =
    userPickedScenario && availableScenarios.includes(userPickedScenario)
      ? userPickedScenario
      : availableScenarios.includes("current")
        ? "current"
        : availableScenarios[0] ?? "current";

  // 명세서 6.1: bust_3d가 없거나 status === "unavailable"인 경우 폴백 처리
  if (!bust3d || bust3d.status === "unavailable") {
    if (!isStreaming) return null;
  }

  return (
    <ViewerBody
      bust3d={bust3d}
      isStreaming={isStreaming}
      dateLabel={dateLabel}
      selectedScenario={selectedScenario}
      availableScenarios={availableScenarios}
      modelLoading={modelLoading}
      loadError={loadError}
      containerRef={containerRef}
      resetViewRef={resetViewRef}
      loadGlbRef={loadGlbRef}
      setModelLoading={setModelLoading}
      setLoadError={setLoadError}
      onSelectScenario={(sc) => setUserPickedScenario(sc)}
      className={className}
    />
  );
}

function ViewerBody({
  bust3d,
  isStreaming,
  dateLabel,
  selectedScenario,
  availableScenarios,
  modelLoading,
  loadError,
  containerRef,
  resetViewRef,
  loadGlbRef,
  setModelLoading,
  setLoadError,
  onSelectScenario,
  className,
}: {
  bust3d?: Bust3dPayload | null;
  isStreaming: boolean;
  dateLabel?: string;
  selectedScenario: BustScenarioKey;
  availableScenarios: BustScenarioKey[];
  modelLoading: boolean;
  loadError: string | null;
  containerRef: React.RefObject<HTMLDivElement | null>;
  resetViewRef: React.MutableRefObject<(() => void) | null>;
  loadGlbRef: React.MutableRefObject<((url: string) => void) | null>;
  setModelLoading: (v: boolean) => void;
  setLoadError: (v: string | null) => void;
  onSelectScenario: (sc: BustScenarioKey) => void;
  className?: string;
}) {
  const activeEntry = bust3d?.glbs?.[selectedScenario];

  // 단일 WebGL 컨텍스트 초기화
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let disposed = false;
    let frameId = 0;
    let currentModel: THREE.Object3D | null = null;
    let envTexture: THREE.Texture | null = null;
    let loadSeq = 0;

    const width = container.clientWidth || 340;
    const height = container.clientHeight || 340;

    // 5.1 렌더러 필수 세팅 (alpha: true로 뒤쪽 Figma 파스텔 라임 그라데이션 투과)
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = 1.03;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.environmentIntensity = 0.6;

    // 5.1 환경맵 로드 (studio_v10.hdr 검증 및 스튜디오 소프트박스 폴백)
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();

    const applyStudioFallbackEnv = () => {
      const studioEnvScene = createPortraitStudioEnvScene();
      const rt = pmrem.fromScene(studioEnvScene, 0.04);
      disposeObject3D(studioEnvScene);
      envTexture?.dispose();
      envTexture = rt.texture;
      scene.environment = envTexture;
      pmrem.dispose();
    };

    new RGBELoader().load(
      HDR_PATH,
      (hdr) => {
        if (disposed) {
          hdr.dispose();
          pmrem.dispose();
          return;
        }
        // 전달 과정에서 UTF-8 텍스트 변환 등으로 RGBE 지수가 깨진 파일(과노출 > 1e4 또는 NaN) 방어
        if (!isValidHdrTexture(hdr)) {
          hdr.dispose();
          applyStudioFallbackEnv();
          return;
        }
        const rt = pmrem.fromEquirectangular(hdr);
        envTexture?.dispose();
        envTexture = rt.texture;
        scene.environment = envTexture;
        hdr.dispose();
        pmrem.dispose();
      },
      undefined,
      () => {
        if (disposed) {
          pmrem.dispose();
          return;
        }
        applyStudioFallbackEnv();
      },
    );

    // 5.1 카메라 (85mm 포트레이트 화각 18도)
    const camera = new THREE.PerspectiveCamera(18, width / height, 0.01, 10);
    const target = new THREE.Vector3(...INITIAL_TARGET);
    camera.position.set(...INITIAL_CAMERA_POS);

    // 5.1 OrbitControls 제한
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(target);
    controls.enableDamping = true;
    controls.enablePan = false;
    controls.minDistance = 0.55;
    controls.maxDistance = 1.8;
    controls.minPolarAngle = 0.9;
    controls.maxPolarAngle = 2.1;
    controls.update();

    resetViewRef.current = () => {
      camera.position.set(...INITIAL_CAMERA_POS);
      controls.target.set(...INITIAL_TARGET);
      controls.update();
    };

    // 5.2 3점 스튜디오 조명 구성
    const addDirLight = (
      hex: number,
      intensity: number,
      azDeg: number,
      elDeg: number,
      castShadow: boolean,
    ) => {
      const az = THREE.MathUtils.degToRad(azDeg);
      const el = THREE.MathUtils.degToRad(elDeg);
      const light = new THREE.DirectionalLight(hex, intensity);
      light.position.set(
        2 * Math.sin(az) * Math.cos(el),
        2 * Math.sin(el),
        2 * Math.cos(az) * Math.cos(el),
      );
      if (castShadow) {
        light.castShadow = true;
        light.shadow.mapSize.set(2048, 2048);
        light.shadow.bias = -0.0005;
        light.shadow.normalBias = 0.002;
      }
      scene.add(light);
    };

    addDirLight(0xfff8f0, 1.24, -28, 26, true); // Key Light
    addDirLight(0xecf2ff, 0.3, 48, 10, false); // Fill Light
    addDirLight(0xfff1e4, 0.88, 135, 22, false); // Rim Light

    const loader = new GLTFLoader();

    // 5.3 모델 루트만 교체 (camera.position 및 controls.target 유지)
    loadGlbRef.current = (glbUrl: string) => {
      const seq = ++loadSeq;
      setModelLoading(true);
      setLoadError(null);

      loader.load(
        glbUrl,
        (gltf) => {
          if (disposed || seq !== loadSeq) {
            disposeObject3D(gltf.scene);
            return;
          }
          if (currentModel) {
            scene.remove(currentModel);
            disposeObject3D(currentModel);
            currentModel = null;
          }

          const root = gltf.scene;
          root.traverse((obj) => {
            if (!(obj as THREE.Mesh).isMesh) return;
            const mesh = obj as THREE.Mesh;
            mesh.receiveShadow = true;

            // 5.3.1 투명 메시 그림자 비활성화 (!mat.transparent && alphaMode !== "BLEND")
            const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
            const isTransparent = mats.some((m) => {
              if (!m) return false;
              const alphaMode = (
                m.userData as { gltfExtensions?: { alphaMode?: string }; alphaMode?: string } | undefined
              )?.alphaMode;
              return Boolean(m.transparent || alphaMode === "BLEND" || m.opacity < 1);
            });
            mesh.castShadow = !isTransparent;
          });

          scene.add(root);
          currentModel = root;
          setModelLoading(false);
        },
        undefined,
        () => {
          if (disposed || seq !== loadSeq) return;
          setModelLoading(false);
          setLoadError("3D 모델을 불러오지 못했어요.");
        },
      );
    };

    const resizeObserver = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect || rect.width === 0 || rect.height === 0) return;
      camera.aspect = rect.width / rect.height;
      camera.updateProjectionMatrix();
      renderer.setSize(rect.width, rect.height);
    });
    resizeObserver.observe(container);

    const animate = () => {
      if (disposed) return;
      frameId = window.requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      disposed = true;
      window.cancelAnimationFrame(frameId);
      resizeObserver.disconnect();
      resetViewRef.current = null;
      loadGlbRef.current = null;

      if (currentModel) {
        scene.remove(currentModel);
        disposeObject3D(currentModel);
        currentModel = null;
      }
      envTexture?.dispose();
      controls.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [containerRef, loadGlbRef, resetViewRef, setLoadError, setModelLoading]);

  useEffect(() => {
    if (!activeEntry) return;
    let cancelled = false;
    let revokeUrl: (() => void) | undefined;
    const abortController = new AbortController();

    setModelLoading(true);
    setLoadError(null);

    void prepareGlbUrlForLoader(activeEntry, abortController.signal)
      .then((resolved) => {
        if (cancelled || !resolved || !loadGlbRef.current) return;
        revokeUrl = resolved.revoke;
        loadGlbRef.current(resolved.url);
      })
      .catch((err) => {
        if (cancelled || (err as Error).name === "AbortError") return;
        setModelLoading(false);
        setLoadError((err as Error).message || "3D 모델을 불러오지 못했어요.");
      });

    return () => {
      cancelled = true;
      abortController.abort();
      revokeUrl?.();
    };
  }, [activeEntry, loadGlbRef, setLoadError, setModelLoading]);

  const qualityWarnings =
    bust3d?.qualityGate?.status === "warn" ? bust3d.qualityGate.warnings : [];

  const todayFormatted =
    dateLabel ??
    new Date().toLocaleDateString("sv-SE"); // Figma 표기 포맷: YYYY-MM-DD

  return (
    <section
      aria-label="내 3D 얼굴 및 경과 시뮬레이션"
      className={cn(
        "flex flex-col gap-3.5 rounded-[24px] bg-[#F4F5F4] p-4",
        className,
      )}
    >
      {/* Figma "내 얼굴 기록 3D / 결과비교 3D" 시그니처: 화이트 → 파스텔 라임 그라데이션 3D 스테이지 */}
      <div className="relative h-[300px] w-full overflow-hidden rounded-[18px] bg-[linear-gradient(102deg,#F8F9F8_0%,#F2F8EA_52%,#DCF2B6_100%)]">
        {/* 좌상단 파스텔 라임 상태 배지 (Figma '내가 표시한 내용' 배지 스타일) */}
        <div className="pointer-events-none absolute top-3.5 left-3.5 z-10 flex items-center gap-1.5">
          <span className="rounded-full bg-brand px-3 py-1 type-caption font-semibold text-foreground">
            {BUST_SCENARIO_META[selectedScenario].label}
          </span>
          {bust3d?.mode && (
            <span className="rounded-full bg-surface/80 px-2.5 py-1 type-caption text-muted-foreground backdrop-blur-xs">
              {bust3d.mode === "3-view" ? "3각도 정밀" : "정면 기준"}
            </span>
          )}
        </div>

        {/* 우상단 미니멀 원형 시점 초기화 버튼 */}
        <button
          type="button"
          onClick={() => resetViewRef.current?.()}
          className="absolute top-3.5 right-3.5 z-10 flex size-8 items-center justify-center rounded-full bg-surface/80 text-muted-foreground shadow-[0_1px_4px_rgba(0,0,0,0.06)] backdrop-blur-xs pressable"
          aria-label="정면 시점으로 초기화"
          title="정면 보기"
        >
          <RotateCcw className="size-3.5" />
        </button>

        {/* Three.js WebGL 캔버스 */}
        <div ref={containerRef} className="size-full touch-none" />

        {(modelLoading || (availableScenarios.length === 0 && isStreaming)) && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2.5 bg-surface/55 backdrop-blur-[2px]">
            <span className="size-6 animate-spin rounded-full border-2 border-brand-strong border-t-transparent" />
            <p className="type-caption text-muted-foreground">
              {availableScenarios.length === 0
                ? "내 3D 얼굴을 준비하고 있어요..."
                : "시뮬레이션 모델을 불러오는 중..."}
            </p>
          </div>
        )}

        {loadError && !modelLoading && (
          <div className="absolute inset-0 flex items-center justify-center bg-surface/80 px-4 text-center">
            <p className="type-caption text-destructive">{loadError}</p>
          </div>
        )}
      </div>

      {/* Figma 카드 하단 날짜 / 안내 메타 행 */}
      <div className="flex items-center justify-between px-1">
        <span className="type-caption text-muted-foreground">{todayFormatted}</span>
        <span className="type-caption text-subtle-foreground">좌우로 드래그해 회전해 보세요</span>
      </div>

      {/* 명세서 2.2: bust_3d.quality_gate.status === "warn" 참고 배너 */}
      {qualityWarnings.length > 0 && (
        <div
          role="status"
          className="rounded-[14px] bg-brand/55 px-4 py-2.5 type-caption text-foreground"
        >
          {qualityWarnings.map((w, idx) => (
            <p key={idx}>{w}</p>
          ))}
        </div>
      )}

      {/* Figma "결과비교 3D" 감성의 풀-필(pill) 4단계 시나리오 비교 탭 */}
      <div className="flex flex-col gap-2.5 rounded-[18px] bg-surface px-3.5 py-3.5">
        <div className="flex items-baseline justify-between gap-2 px-0.5">
          <h3 className="type-body-strong">경과 비교하기</h3>
          <span className="type-caption text-muted-foreground">루틴 실천 전·후 예상 변화</span>
        </div>

        <div
          role="tablist"
          aria-label="시뮬레이션 시나리오 선택"
          className="grid grid-cols-2 gap-2 sm:grid-cols-4"
        >
          {BUST_SCENARIOS.map((sc) => {
            const ready = availableScenarios.includes(sc);
            const selected = selectedScenario === sc;
            return (
              <button
                key={sc}
                role="tab"
                type="button"
                aria-selected={selected}
                disabled={!ready}
                onClick={() => onSelectScenario(sc)}
                className={cn(
                  "flex h-9 items-center justify-center gap-1.5 rounded-full px-3 text-center type-caption transition-colors",
                  selected && ready
                    ? "bg-brand font-semibold text-foreground"
                    : ready
                      ? "bg-[#F4F5F4] text-muted-foreground pressable"
                      : "cursor-not-allowed bg-[#F4F5F4]/60 text-subtle-foreground",
                )}
              >
                <span>{BUST_SCENARIO_META[sc].label}</span>
                {!ready && isStreaming && (
                  <span className="size-2.5 animate-spin rounded-full border border-subtle-foreground border-t-transparent" />
                )}
              </button>
            );
          })}
        </div>

        <p className="px-1 type-caption text-muted-foreground">
          {BUST_SCENARIO_META[selectedScenario].description}
        </p>
      </div>
    </section>
  );
}

/**
 * 명세서 5.3.4 GPU 메모리 해제:
 * 이전 GLB의 geometry.dispose(), material.dispose(), 모든 텍스처의 dispose()를 반드시 호출한다.
 */
function disposeObject3D(root: THREE.Object3D) {
  const disposedMaterials = new Set<THREE.Material>();
  const disposedTextures = new Set<THREE.Texture>();

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) {
      mesh.geometry.dispose();
    }
    if (!mesh.material) return;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of materials) {
      if (!mat || disposedMaterials.has(mat)) continue;
      disposedMaterials.add(mat);

      for (const value of Object.values(mat)) {
        if (value && (value as THREE.Texture).isTexture && !disposedTextures.has(value as THREE.Texture)) {
          disposedTextures.add(value as THREE.Texture);
          (value as THREE.Texture).dispose();
        }
      }
      mat.dispose();
    }
  });
}

/**
 * HDR 텍스처 픽셀이 파일 인코딩 손상(예: UTF-8 치환 문자 0xEF 0xBF 0xBD로 인한 지수 폭발) 없이
 * 정상적인 스튜디오 다이나믹 레인지 내에 있는지 검증한다.
 */
function isValidHdrTexture(hdr: THREE.DataTexture): boolean {
  const data = hdr.image?.data as ArrayLike<number> | undefined;
  if (!data || data.length < 16) return false;
  const step = Math.max(4, Math.floor(data.length / 512) * 4);
  let sum = 0;
  let samples = 0;
  for (let i = 0; i < data.length; i += step) {
    const r = THREE.DataUtils.fromHalfFloat(data[i]);
    const g = THREE.DataUtils.fromHalfFloat(data[i + 1]);
    const b = THREE.DataUtils.fromHalfFloat(data[i + 2]);
    if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return false;
    if (r > 50_000 || g > 50_000 || b > 50_000) return false;
    sum += (r + g + b) / 3;
    samples++;
  }
  const avg = samples > 0 ? sum / samples : 0;
  return avg > 0 && avg < 50;
}

/**
 * studio_v10.hdr 미배치 또는 파일 손상 시 사용하는 어두운 스튜디오 배경 + 3점 소프트박스 환경맵 씬.
 * 기존 흰 방(RoomEnvironment)과 달리 과도한 주변광 들뜸 없이 피부 윤곽 음영과 눈동자 캐치라이트를 자연스럽게 재현한다.
 */
function createPortraitStudioEnvScene(): THREE.Scene {
  const envScene = new THREE.Scene();
  // 밝고 화사한 포트레이트 스튜디오 주변광 (피부가 어둡고 칙칙하게 죽지 않도록 고른 확산광 제공)
  envScene.background = new THREE.Color(0xd8d4ce);

  const addPanel = (
    colorHex: number,
    intensity: number,
    w: number,
    h: number,
    pos: [number, number, number],
  ) => {
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(colorHex).multiplyScalar(intensity),
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    mesh.position.set(...pos);
    mesh.lookAt(0, 0, 0);
    envScene.add(mesh);
  };

  // 전면/좌우 대형 스튜디오 화이트 디퓨저
  addPanel(0xfffaf4, 2.4, 5.0, 4.5, [-2.0, 1.4, 3.5]);
  addPanel(0xf4f7ff, 1.9, 5.0, 4.5, [2.4, 1.0, 3.2]);
  // 상단 탑라이트 및 후면 림 소프트박스
  addPanel(0xfff6ec, 2.1, 5.0, 3.5, [0, 3.6, 0.5]);
  addPanel(0xfff3e6, 1.8, 4.5, 2.5, [0.4, 2.4, -3.0]);
  // 하단 화이트 리플렉터(반사판) — 턱 밑·눈 밑 시커먼 그늘 제거
  addPanel(0xf5f2ee, 1.5, 5.0, 5.0, [0, -2.4, 1.8]);

  return envScene;
}

