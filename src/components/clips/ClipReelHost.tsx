"use client";

/* Where the reel of clips opens (ClipReel), mounted once in the root
   layout; its code is fetched the first time somebody taps a clip. It
   has an entry of its own in the browser's history, at the same
   address, so Back on a phone closes it and not the page under it. */

import { useCallback, useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { REEL_EVENT, type ReelRequest } from "@/lib/clipReel";
import { navigateTo } from "@/lib/progress";

const ClipReel = dynamic(() => import("./ClipReel"), { ssr: false });
const MARK = "agoraReel";

export default function ClipReelHost() {
  const router = useRouter();
  const [start, setStart] = useState<ReelRequest | null>(null);

  useEffect(() => {
    const onOpen = (e: Event) => {
      /* The page's own state goes along, so that coming back to the
         entry under this one is coming back to the same page. */
      if (!window.history.state?.[MARK]) window.history.pushState({ ...window.history.state, [MARK]: true }, "", window.location.href);
      setStart((e as CustomEvent<ReelRequest>).detail);
    };
    const onBack = () => setStart(null);
    window.addEventListener(REEL_EVENT, onOpen);
    window.addEventListener("popstate", onBack);
    return () => {
      window.removeEventListener(REEL_EVENT, onOpen);
      window.removeEventListener("popstate", onBack);
    };
  }, []);

  const close = useCallback(() => {
    if (window.history.state?.[MARK]) window.history.back();
    else setStart(null);
  }, []);
  /* In the reel's own entry: Back from there is the page it was over. */
  const leave = useCallback((href: string) => {
    setStart(null);
    navigateTo({ push: (to) => router.replace(to) }, href);
  }, [router]);

  return start ? <ClipReel key={start.post.id} start={start} onClose={close} onLeave={leave} /> : null;
}
