import type { Metadata } from "next";
import { AppShell } from "@/components/app/app-shell";
import { TopBar } from "@/components/app/top-bar";
import { ModelAPreviewView } from "./preview-view";

export const metadata: Metadata = { title: "Model A v5.3.0 프리뷰 · OPP" };

export default function ConsultPreviewPage() {
  return (
    <AppShell>
      <TopBar title="3D 피부 분석 프리뷰" />
      <ModelAPreviewView />
    </AppShell>
  );
}
