/* Fitting a room's thumbnail (Jordan, 2026-12-06: "we also need to add a
   thumbnail crop so when u upload an image u can make it fit"). The
   picked picture fills a 16:9 frame, the shape of the feed's and the
   replays' cards; drag it to move it and pinch to zoom, as in Photos. A
   dashed square in the middle is what the square cards (live tiles, the
   site's home page) show of it, since they take the middle. "Use photo"
   cuts the frame out at 1280×720 (thumbnailFrame in roomThumbnail.ts) and
   hands back the cut picture, so what you saw is what goes up.

   The app has no gesture library, so the pinch is a PanResponder reading
   the touches: one finger moves the picture, two zoom it about the point
   between them. The picture always covers the frame. */
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Animated, Modal, PanResponder, Text, View, useWindowDimensions, type GestureResponderEvent } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { PickedImage } from "./postImages";
import { cropToThumbnail, THUMB_ASPECT } from "./roomThumbnail";
import { CloseButton, DIM, ErrorBox, TEXT, YellowButton } from "./sheetParts";
import { fonts } from "./theme";

const MAX_ZOOM = 5;
const SIDE = 16;

type Pt = { x: number; y: number };
type Anchor = { count: number; t: Pt; z: number; p: Pt; d: number };

function touchesOf(e: GestureResponderEvent): Pt[] {
  return e.nativeEvent.touches.map((t) => ({ x: t.pageX, y: t.pageY }));
}

export function ThumbCropModal({ image, onDone, onCancel }: { image: PickedImage | null; onDone: (cut: PickedImage) => void; onCancel: () => void }) {
  return (
    <Modal visible={!!image} animationType="slide" presentationStyle="fullScreen" onRequestClose={onCancel}>
      {image && <Cropper image={image} onDone={onDone} onCancel={onCancel} />}
    </Modal>
  );
}

function Cropper({ image, onDone, onCancel }: { image: PickedImage; onDone: (cut: PickedImage) => void; onCancel: () => void }) {
  const insets = useSafeAreaInsets();
  const { width: screenW } = useWindowDimensions();
  /* The frame: the screen's width less a margin, at 16:9. */
  const W = screenW - SIDE * 2;
  const H = Math.round(W / THUMB_ASPECT);
  const w = image.width || W;
  const h = image.height || H;
  /* At zoom 1 the picture just covers the frame. */
  const base = Math.max(W / w, H / h);
  const baseW = w * base;
  const baseH = h * base;

  /* Where the picture is: its centre's offset from the frame's centre, and its zoom. */
  const t = useRef({ x: 0, y: 0 });
  const z = useRef(1);
  const tx = useRef(new Animated.Value(0)).current;
  const ty = useRef(new Animated.Value(0)).current;
  const zoom = useRef(new Animated.Value(1)).current;
  /* The frame's centre on the screen, for the point a pinch zooms about. */
  const frameRef = useRef<View>(null);
  const centre = useRef<Pt>({ x: screenW / 2, y: 0 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const place = (nt: Pt, nz: number) => {
    const zz = Math.min(MAX_ZOOM, Math.max(1, nz));
    const maxX = (baseW * zz - W) / 2;
    const maxY = (baseH * zz - H) / 2;
    t.current = { x: Math.max(-maxX, Math.min(maxX, nt.x)), y: Math.max(-maxY, Math.min(maxY, nt.y)) };
    z.current = zz;
    tx.setValue(t.current.x);
    ty.setValue(t.current.y);
    zoom.setValue(zz);
  };

  const anchor = useRef<Anchor | null>(null);
  const setAnchor = (pts: Pt[]) => {
    const two = pts.length >= 2;
    const p = two ? { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 } : pts[0] ?? { x: 0, y: 0 };
    anchor.current = { count: Math.min(2, pts.length), t: { ...t.current }, z: z.current, p, d: two ? Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) : 0 };
  };

  const responder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: (e) => setAnchor(touchesOf(e)),
    onPanResponderMove: (e) => {
      const pts = touchesOf(e);
      const a = anchor.current;
      /* A finger added or lifted: carry on from here. */
      if (!a || Math.min(2, pts.length) !== a.count) { setAnchor(pts); return; }
      if (a.count === 1) {
        place({ x: a.t.x + pts[0].x - a.p.x, y: a.t.y + pts[0].y - a.p.y }, a.z);
        return;
      }
      const m = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
      const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const nz = Math.min(MAX_ZOOM, Math.max(1, a.z * (a.d ? d / a.d : 1)));
      /* Zoom about the point between the fingers, which also moves the picture as they move. */
      const k = nz / a.z;
      const c = centre.current;
      const m0 = { x: a.p.x - c.x, y: a.p.y - c.y };
      const m1 = { x: m.x - c.x, y: m.y - c.y };
      place({ x: m1.x - (m0.x - a.t.x) * k, y: m1.y - (m0.y - a.t.y) * k }, nz);
    },
    onPanResponderRelease: () => { anchor.current = null; },
    onPanResponderTerminate: () => { anchor.current = null; },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [W, H, baseW, baseH]);

  /* A new picture starts centred and unzoomed. */
  useEffect(() => { place({ x: 0, y: 0 }, 1); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [image.uri]);

  const use = async () => {
    setBusy(true);
    setError(null);
    try {
      /* The frame in the picture's own pixels. */
      const s = base * z.current;
      const left = W / 2 + t.current.x - (baseW * z.current) / 2;
      const top = H / 2 + t.current.y - (baseH * z.current) / 2;
      const cw = Math.min(w, W / s);
      const ch = Math.min(h, H / s);
      const ox = Math.max(0, Math.min(w - cw, -left / s));
      const oy = Math.max(0, Math.min(h - ch, -top / s));
      onDone(await cropToThumbnail(image, { originX: Math.round(ox), originY: Math.round(oy), width: Math.floor(cw), height: Math.floor(ch) }));
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "Couldn't cut the picture — try again.");
      setBusy(false);
    }
  };

  /* The middle square a square card shows: as wide as the frame is tall. */
  const square = H;
  return (
    <View style={{ flex: 1, backgroundColor: "#000" }}>
      <View style={{ paddingTop: insets.top + 10, paddingHorizontal: 20, paddingBottom: 10, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <Text style={{ flex: 1, color: TEXT, fontFamily: fonts.title, fontSize: 24, letterSpacing: -0.4 }}>Fit the thumbnail</Text>
        <CloseButton onPress={onCancel} />
      </View>
      {/* The whole middle takes the fingers, so a drag can start off the frame. */}
      <View style={{ flex: 1, justifyContent: "center", overflow: "hidden" }} {...responder.panHandlers}>
        <View
          ref={frameRef}
          onLayout={() => frameRef.current?.measureInWindow((x, y, fw, fh) => { centre.current = { x: x + fw / 2, y: y + fh / 2 }; })}
          style={{ marginHorizontal: SIDE, width: W, height: H }}
        >
          {/* The picture, past the frame's edges too (dimmed there), as in Photos. */}
          <Animated.Image
            source={{ uri: image.uri }}
            resizeMode="cover"
            style={{ position: "absolute", left: (W - baseW) / 2, top: (H - baseH) / 2, width: baseW, height: baseH, transform: [{ translateX: tx }, { translateY: ty }, { scale: zoom }] }}
          />
        </View>
        {/* The dimming outside the frame: four solid bands. */}
        <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, justifyContent: "center" }}>
          <View style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.72)" }} />
          <View style={{ height: H, flexDirection: "row" }}>
            <View style={{ width: SIDE, backgroundColor: "rgba(0,0,0,0.72)" }} />
            <View style={{ width: W, height: H, borderWidth: 1.5, borderColor: "#fff", borderRadius: 2, flexDirection: "row", justifyContent: "center", gap: square - 2 }}>
              <Dashes height={H - 3} />
              <Dashes height={H - 3} />
            </View>
            <View style={{ width: SIDE, backgroundColor: "rgba(0,0,0,0.72)" }} />
          </View>
          <View style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.72)" }} />
        </View>
      </View>
      <View style={{ paddingHorizontal: 20, paddingTop: 10, paddingBottom: insets.bottom + 14, gap: 12 }}>
        {error && <ErrorBox>{error}</ErrorBox>}
        <Text style={{ color: DIM, fontFamily: fonts.body, fontSize: 13, lineHeight: 18, textAlign: "center" }}>Drag to move, pinch to zoom. Square cards show the part between the dashed lines.</Text>
        {busy ? (
          <View style={{ height: 50, alignItems: "center", justifyContent: "center" }}><ActivityIndicator color="#fff" /></View>
        ) : (
          <YellowButton label="Use photo" disabled={false} onPress={() => void use()} />
        )}
      </View>
    </View>
  );
}

/* A dashed upright line (iOS draws a dashed border only on all four sides). */
function Dashes({ height }: { height: number }) {
  const n = Math.max(1, Math.floor((height + 5) / 11));
  return (
    <View style={{ width: 1, height, justifyContent: "space-between" }}>
      {Array.from({ length: n }, (_, i) => <View key={i} style={{ width: 1, height: 6, backgroundColor: "rgba(255,255,255,0.6)" }} />)}
    </View>
  );
}
