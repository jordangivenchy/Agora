"use client";

/* The call's settings panel with no call (app/dev/settings): for looking
   at it without opening a room, which on a development server would
   write to the live database. No devices, no room; the switches that
   keep their choice on this device work as they do in a call.
   Development only. */

import { useState } from "react";
import CallSettings from "./CallSettings";
import "@/app/agora/agora.css";

export default function CallSettingsPreview() {
  const [volume, setVolume] = useState(1);
  const [simple, setSimple] = useState(false);
  const [small, setSmall] = useState(true);
  const nothing = () => {};
  return (
    <main className="ag-root" style={{ minHeight: "100vh", background: "#000", padding: 20, boxSizing: "border-box" }}>
      <aside className="ag-sidebar" style={{ position: "static", width: 360, height: "calc(100vh - 40px)" }}>
        <CallSettings
          cameras={[]}
          activeCameraId={null}
          onSwitchCamera={nothing}
          mics={[]}
          activeMicId={null}
          onSwitchMic={nothing}
          speakers={[]}
          activeSpeakerId={null}
          onSwitchSpeaker={nothing}
          outputVolume={volume}
          onOutputVolume={setVolume}
          getMicStreamTrack={() => null}
          simpleStage={simple}
          onSimpleStage={setSimple}
          smallFaces={small}
          onSmallFaces={setSmall}
          onClose={nothing}
        />
      </aside>
    </main>
  );
}
