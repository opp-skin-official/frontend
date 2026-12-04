import type { Metadata } from "next";
import { AppShell } from "@/components/app/app-shell";
import { BottomTabBar } from "@/components/app/bottom-tab-bar";
import { TopBar } from "@/components/app/top-bar";
import { FaceScanHubView } from "../face-scan-view";

export const metadata: Metadata = { title: "내 얼굴 기록 · OPP" };

export default async function ProfileFaceByIdPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <AppShell>
      <TopBar title="내 얼굴 기록" />
      <FaceScanHubView scanId={Number(id)} />
      <BottomTabBar />
    </AppShell>
  );
}
