/* "Simple stage": no 3D amphitheatre, as the site's call settings have it
   (lib/stageQuality.ts). The room's audience view is the site's three.js
   scene in a web view (amphitheater.tsx), drawn every frame: the first
   thing to suspect when a room feels slow or the phone gets warm. With
   this on, the scene isn't drawn at all and the room sits on plain black,
   the site's flat backdrop; the strip, the dock and the switch stay. Kept
   on this phone across rooms. (The site also turns it on by itself for a
   browser drawing without a graphics card; every phone has one.) */
import { useEffect, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";

const KEY = "agora:simple-stage";
let simple = false;
let read = false;
const listeners = new Set<(on: boolean) => void>();

void AsyncStorage.getItem(KEY).then((v) => {
  read = true;
  if ((v === "1") !== simple) { simple = v === "1"; listeners.forEach((l) => l(simple)); }
}, () => { read = true; });

export function setSimpleStage(on: boolean): void {
  simple = on;
  listeners.forEach((l) => l(on));
  void AsyncStorage.setItem(KEY, on ? "1" : "0").catch(() => undefined);
}

/** Whether the room draws the plain stage instead of the 3D one. */
export function useSimpleStage(): boolean {
  const [on, setOn] = useState(simple);
  useEffect(() => {
    listeners.add(setOn);
    if (read) setOn(simple);
    return () => { listeners.delete(setOn); };
  }, []);
  return on;
}
