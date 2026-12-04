"use client";

import * as THREE from "three";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import type { BustScenarioKey } from "@/lib/model-a";

type ScenarioVisualSpec = {
  skinHex: number;
  roughness: number;
  clearcoat: number;
  spotCount: number;
  spotHex: number;
  spotOpacity: number;
};

const SCENARIO_SPECS: Record<BustScenarioKey, ScenarioVisualSpec> = {
  current: {
    skinHex: 0xeac0a6,
    roughness: 0.46,
    clearcoat: 0.18,
    spotCount: 8,
    spotHex: 0xd15b56,
    spotOpacity: 0.72,
  },
  managed_day_7: {
    skinHex: 0xedd6be,
    roughness: 0.38,
    clearcoat: 0.25,
    spotCount: 4,
    spotHex: 0xd9827b,
    spotOpacity: 0.45,
  },
  managed_day_14: {
    skinHex: 0xf1dcc6,
    roughness: 0.31,
    clearcoat: 0.34,
    spotCount: 1,
    spotHex: 0xe3a59d,
    spotOpacity: 0.25,
  },
  unmanaged_day_7: {
    skinHex: 0xe5b59b,
    roughness: 0.54,
    clearcoat: 0.12,
    spotCount: 13,
    spotHex: 0xc9413b,
    spotOpacity: 0.85,
  },
};

const TROUBLE_COORDS: [number, number, number][] = [
  [-0.042, -0.018, 0.032],
  [-0.052, -0.035, 0.022],
  [0.044, -0.02, 0.031],
  [0.051, -0.038, 0.02],
  [0.0, 0.052, 0.036],
  [-0.022, 0.048, 0.038],
  [0.018, -0.072, 0.026],
  [-0.016, -0.075, 0.025],
  [-0.06, -0.005, 0.014],
  [0.058, -0.006, 0.015],
  [0.024, 0.046, 0.037],
  [-0.034, -0.052, 0.024],
  [0.035, -0.054, 0.023],
];

/**
 * 실제 GLTFExporter를 사용해 브라우저 메모리에서 표준 glTF 2.0 바이너리(.glb) Blob URL을 생성한다.
 * - 카메라 타깃 [0, -0.0127, -0.05] 및 FOV 18deg(실제 인체 두상 약 22cm 스케일)에 정확히 정렬
 * - 불투명 피부 PBR 재질(clearcoat, sheen) + 반투명 안구 외피(transparent: true) 포함하여
 *   명세서 5.3의 투명 메시 그림자 제외 규칙까지 실제로 검증할 수 있다.
 */
export async function generateSampleBustGlbUrl(scenario: BustScenarioKey): Promise<string> {
  const spec = SCENARIO_SPECS[scenario];
  const group = new THREE.Group();
  // 카메라 타깃 [0, -0.0127, -0.05] 중심 배치
  group.position.set(0, -0.0127, -0.05);

  const skinMat = new THREE.MeshPhysicalMaterial({
    color: spec.skinHex,
    roughness: spec.roughness,
    metalness: 0.0,
    clearcoat: spec.clearcoat,
    clearcoatRoughness: 0.35,
    sheen: 0.35,
    sheenRoughness: 0.6,
    sheenColor: new THREE.Color(0xffece0),
  });

  // 두상 본체
  const headGeo = new THREE.SphereGeometry(0.088, 48, 48);
  headGeo.scale(0.88, 1.14, 0.96);
  const headMesh = new THREE.Mesh(headGeo, skinMat);
  headMesh.position.set(0, 0.015, 0);
  group.add(headMesh);

  // 목 & 상부 흉상(Bust)
  const neckGeo = new THREE.CylinderGeometry(0.042, 0.052, 0.09, 32);
  const neckMesh = new THREE.Mesh(neckGeo, skinMat);
  neckMesh.position.set(0, -0.095, -0.012);
  group.add(neckMesh);

  const bustGeo = new THREE.SphereGeometry(0.12, 36, 24);
  bustGeo.scale(1.35, 0.42, 0.72);
  const bustMat = new THREE.MeshStandardMaterial({ color: 0xd8ded9, roughness: 0.75 });
  const bustMesh = new THREE.Mesh(bustGeo, bustMat);
  bustMesh.position.set(0, -0.145, -0.015);
  group.add(bustMesh);

  // 코
  const noseGeo = new THREE.ConeGeometry(0.016, 0.044, 24);
  const noseMesh = new THREE.Mesh(noseGeo, skinMat);
  noseMesh.position.set(0, 0.008, 0.088);
  noseMesh.rotation.x = Math.PI * 0.14;
  group.add(noseMesh);

  // 양쪽 귀
  const earGeo = new THREE.SphereGeometry(0.02, 20, 20);
  earGeo.scale(0.45, 1.15, 0.7);
  const leftEar = new THREE.Mesh(earGeo, skinMat);
  leftEar.position.set(-0.078, 0.012, -0.006);
  const rightEar = new THREE.Mesh(earGeo, skinMat);
  rightEar.position.set(0.078, 0.012, -0.006);
  group.add(leftEar, rightEar);

  // 입술
  const lipGeo = new THREE.TorusGeometry(0.018, 0.0055, 14, 28, Math.PI);
  const lipMat = new THREE.MeshPhysicalMaterial({
    color: 0xd47c78,
    roughness: 0.32,
    clearcoat: 0.45,
  });
  const lipMesh = new THREE.Mesh(lipGeo, lipMat);
  lipMesh.position.set(0, -0.026, 0.079);
  lipMesh.rotation.x = Math.PI;
  group.add(lipMesh);

  // 눈(공막 + 홍채 + 명세서 5.3.1 검증용 반투명 각막 외피 eye_occ)
  const scleraMat = new THREE.MeshStandardMaterial({ color: 0xfafafa, roughness: 0.2 });
  const irisMat = new THREE.MeshStandardMaterial({ color: 0x3a2a20, roughness: 0.25 });
  const eyeOccMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.18,
    roughness: 0.05,
    clearcoat: 1.0,
  });

  for (const dir of [-1, 1]) {
    const x = dir * 0.031;
    const y = 0.028;
    const z = 0.074;

    const eyeball = new THREE.Mesh(new THREE.SphereGeometry(0.012, 20, 20), scleraMat);
    eyeball.position.set(x, y, z);

    const iris = new THREE.Mesh(new THREE.SphereGeometry(0.0065, 16, 16), irisMat);
    iris.position.set(x, y, z + 0.0075);

    const eyeOcc = new THREE.Mesh(new THREE.SphereGeometry(0.0132, 20, 20), eyeOccMat);
    eyeOcc.name = dir < 0 ? "eye_occ_L" : "eye_occ_R";
    eyeOcc.position.set(x, y, z);

    group.add(eyeball, iris, eyeOcc);
  }

  // 시나리오별 볼·이마·턱선 트러블/홍조 표현
  if (spec.spotCount > 0) {
    const spotMat = new THREE.MeshStandardMaterial({
      color: spec.spotHex,
      roughness: 0.55,
      transparent: true,
      opacity: spec.spotOpacity,
    });
    const spotGeo = new THREE.SphereGeometry(0.0055, 12, 12);
    for (let i = 0; i < Math.min(spec.spotCount, TROUBLE_COORDS.length); i++) {
      const [sx, sy, sz] = TROUBLE_COORDS[i];
      const spot = new THREE.Mesh(spotGeo, spotMat);
      spot.position.set(sx, sy + 0.015, sz + 0.052);
      group.add(spot);
    }
  }

  const exporter = new GLTFExporter();
  const arrayBuffer = await exporter.parseAsync(group, { binary: true });
  const blob = new Blob([arrayBuffer as ArrayBuffer], { type: "model/gltf-binary" });
  return URL.createObjectURL(blob);
}
