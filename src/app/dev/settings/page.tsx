import { notFound } from "next/navigation";
import CallSettingsPreview from "@/components/agora/CallSettingsPreview";

/* The call's settings panel, looked at without a call. On a development
   server only; anywhere else there is no such page. */
export default function CallSettingsPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <CallSettingsPreview />;
}
