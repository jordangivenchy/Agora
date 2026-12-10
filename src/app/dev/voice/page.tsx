import { notFound } from "next/navigation";
import VoicePreview from "@/components/agora/VoicePreview";

/* The ring around a talking person, tried without a call: your own
   microphone if you allow it, and made-up people (a voice that comes
   through a real connection the way a caller's does, someone who only
   types, someone talking over a fan). Each window says what decided its
   ring and how loud it heard them. On a development server only;
   anywhere else there is no such page. */
export default function VoicePreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <VoicePreview />;
}
