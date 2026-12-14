/* The hero's "What's new" slide, as the site's on a phone
   (components/UpdatesSlide.tsx): a short path of stops, the ones behind
   added, the one ahead on the way. The path is its dots; the picked stop
   is written under it, and a tap anywhere off a dot opens the Updates
   page (app/updates.tsx), where everything is listed. The stops are the
   site's own list (src/lib/updates.ts, pathStops).

   Which stop is picked is the carousel's to hold (hero.tsx), not this
   slide's: the strip draws a second copy of its end slides so it can
   loop, and the copy must show the same stop.

   No picture: the page's own black between two faint edges. The title
   and the path are at the top, and "See every update" at the foot,
   where the neighbouring slides keep their buttons. The picked stop is
   written between them and has all of that room: whatever height the
   fullest slide gives the hero goes to its words (more lines of them),
   never to an empty band under the title. The dot, the line and the
   dashes are the Updates page's too. */
import { Fragment, useRef, useState } from "react";
import { StyleSheet, Text, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from "react-native";
import { Pressable } from "./pressable";
import { colors, fonts } from "./theme";
import { dayLabel, type Update } from "../../src/lib/updates";

/** The path's line: a solid grey, the one the hero's own dots rest in. */
export const PATH_LINE = "#3a3a45";
const DOT = 11;

/** A stop on the path: filled once it is added, a ring while it is on the way, yellow when picked. */
export function StopDot({ next, on }: { next?: boolean; on?: boolean }) {
  return (
    <View
      style={next
        ? { width: DOT, height: DOT, borderRadius: DOT / 2, borderWidth: 1.5, borderColor: on ? colors.yellow : colors.muted }
        : { width: DOT, height: DOT, borderRadius: DOT / 2, backgroundColor: on ? colors.yellow : colors.text }}
    />
  );
}

/** The stretch that leads to a stop still on the way: dashes, drawn one
    by one (iOS draws a dashed border only on all four sides) and cut off
    where the stretch ends. `style` gives it its place and its length. */
export function Dashes({ upright, style }: { upright?: boolean; style?: StyleProp<ViewStyle> }) {
  /* Enough for a usual stretch at once; the exact count once it is laid out. */
  const [length, setLength] = useState(160);
  const count = Math.max(1, Math.ceil(length / 7));
  return (
    <View
      pointerEvents="none"
      onLayout={(e) => setLength(Math.ceil(upright ? e.nativeEvent.layout.height : e.nativeEvent.layout.width))}
      style={[{ flexDirection: upright ? "column" : "row", overflow: "hidden" }, style]}
    >
      {Array.from({ length: count }, (_, i) => (
        <View key={i} style={upright ? { width: 1, height: 4, marginBottom: 3, backgroundColor: PATH_LINE } : { width: 4, height: 1, marginRight: 3, backgroundColor: PATH_LINE }} />
      ))}
    </View>
  );
}

const PAD_TOP = 18;
/* Its neighbours' panels end here too, so the buttons line up as the strip moves. */
const PAD_BOTTOM = 12;
/* The least between the title and the path. */
const GAP = 14;
const EDGE = StyleSheet.hairlineWidth;
/* The least room for a stop's words (a title on two lines, four lines
   about it), kept for every stop: the hero must not change its height
   as the stops are picked. The path is above them, so it never moves
   under a finger either. */
const NAME_LINE = 23;
const TEXT_LINE = 18.5;
const LEAST_LINES = 4;
const NAME_ROOM = 4 + 2 * NAME_LINE + 5;
const WORDS = NAME_ROOM + LEAST_LINES * TEXT_LINE;
/* Between the words and the button. */
const FOOT_GAP = 10;

type Part = "head" | "path" | "foot";

export function UpdatesSlide({ stops, shown, onPick, onOpen, onMeasure }: {
  /** The path, oldest first, the one on the way last. */
  stops: Update[];
  /** The picked stop. */
  shown: Update;
  onPick: (id: string) => void;
  /** Open the Updates page. */
  onOpen: () => void;
  /** The height its words need, so the hero is never shorter than this slide. */
  onMeasure: (height: number) => void;
}) {
  /* The fixed parts are measured; the words take what the hero has left. */
  const parts = useRef<Record<Part, number>>({ head: 0, path: 0, foot: 0 });
  const part = (key: Part) => (e: LayoutChangeEvent) => {
    parts.current[key] = e.nativeEvent.layout.height;
    const { head, path, foot } = parts.current;
    if (head && path && foot) onMeasure(PAD_TOP + head + GAP + path + WORDS + FOOT_GAP + foot + PAD_BOTTOM + 2 * EDGE);
  };
  /* As many lines about the stop as the room holds, four at the least. */
  const [room, setRoom] = useState(WORDS);
  const lines = Math.max(LEAST_LINES, Math.floor((room - NAME_ROOM) / TEXT_LINE));
  return (
    /* Not one element to a screen reader: the stops and the link are reached on their own. */
    <Pressable
      onPress={onOpen}
      accessible={false}
      style={{ flex: 1, backgroundColor: colors.bg, borderTopWidth: EDGE, borderBottomWidth: EDGE, borderColor: colors.hairline, paddingHorizontal: 20, paddingTop: PAD_TOP, paddingBottom: PAD_BOTTOM }}
    >
      <View onLayout={part("head")}>
        <Text accessibilityRole="header" style={{ color: colors.text, fontFamily: fonts.title, fontSize: 19, lineHeight: 24 }}>What's new on AgoraSphere</Text>
        <Text style={{ color: colors.muted, fontFamily: fonts.body, fontSize: 12.5, lineHeight: 18, marginTop: 2 }}>What we've added lately, and what's on the way.</Text>
      </View>
      <View onLayout={part("path")} style={{ marginTop: GAP }}>
        {/* The path: a dot a stop, a line from each to the next, dashed to the one on the way. */}
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          {stops.map((s, n) => {
            const on = s.id === shown.id;
            const next = s.state === "next";
            return (
              <Fragment key={s.id}>
                {n > 0 && (next ? <Dashes style={{ flex: 1, height: 1 }} /> : <View style={{ flex: 1, height: 1, backgroundColor: PATH_LINE }} />)}
                <Pressable
                  onPress={() => onPick(s.id)}
                  hitSlop={{ left: 16, right: 16 }}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={`${next ? "On the way" : dayLabel(s.date, true)}: ${s.title}`}
                  style={{ width: DOT, height: 44, justifyContent: "center" }}
                >
                  <StopDot next={next} on={on} />
                </Pressable>
              </Fragment>
            );
          })}
        </View>
        <Text style={{ color: colors.muted, fontFamily: fonts.body, fontSize: 12, lineHeight: 16, marginTop: 4 }}>
          {shown.state === "next" ? "On the way" : `Added ${dayLabel(shown.date, true)}`}
        </Text>
      </View>
      <View onLayout={(e) => setRoom(e.nativeEvent.layout.height)} style={{ flex: 1, minHeight: WORDS, overflow: "hidden" }}>
        <Text numberOfLines={2} style={{ color: colors.text, fontFamily: fonts.title, fontSize: 18, lineHeight: NAME_LINE, marginTop: 4 }}>{shown.title}</Text>
        <Text numberOfLines={lines} style={{ color: "#a9a9b4", fontFamily: fonts.body, fontSize: 13, lineHeight: TEXT_LINE, marginTop: 5 }}>{shown.text}</Text>
      </View>
      <View onLayout={part("foot")} style={{ flexDirection: "row", marginTop: FOOT_GAP }}>
        <Pressable
          onPress={onOpen}
          accessibilityRole="link"
          style={({ pressed }) => ({ height: 34, paddingHorizontal: 15, borderRadius: 17, alignItems: "center", justifyContent: "center", backgroundColor: pressed ? "#ffc22e" : colors.yellow })}
        >
          <Text style={{ color: colors.ink, fontFamily: fonts.bold, fontSize: 13.5 }}>See every update</Text>
        </Pressable>
      </View>
    </Pressable>
  );
}
