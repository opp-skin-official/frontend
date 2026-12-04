import type { Metadata } from "next";
import { AppShell } from "@/components/app/app-shell";
import { BottomTabBar } from "@/components/app/bottom-tab-bar";
import { TopBar } from "@/components/app/top-bar";
import { FaceScanHubView } from "./face-scan-view";

export const metadata: Metadata = { title: "내 3D 얼굴 · OPP" };

export default function ProfileFacePage() {
  return (
    <AppShell>
      <TopBar title="내 3D 얼굴" />
      <FaceScanHubView />
      <BottomTabBar />
    </AppShell>
  );
}
