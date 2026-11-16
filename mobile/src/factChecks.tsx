/* A recording's fact checks in the app — the site's (components/agora/
   FactChecks.tsx) on a phone: the card over the picture while a checked
   moment plays, inline and in full screen, and a row for each in the
   list, with why and the pages it rests on.
   Verdicts, colours and the reading of rows are shared with the site
   (src/lib/factCheck/verdicts). */
import { Linking, StyleSheet, Text, View, type TextStyle } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Pressable } from "./pressable";
import { colors, fonts } from "./theme";
import { VERDICT_COLOR, VERDICT_LABEL, hostOf, type FactCheck, type Verdict } from "../../src/lib/factCheck/verdicts";
import { quoteRange } from "../../src/lib/factCheck/inline";

/** The verdict: a dot and the word, in its colour. No tinted box (Jordan,
    2026-11-15: no tinted boxes anywhere). */
export function VerdictPill({ verdict }: { verdict: Verdict }) {
  const color = VERDICT_COLOR[verdict];
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 5, height: 22 }}>
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: color }} />
      <Text style={{ color, fontFamily: fonts.bold, fontSize: 12 }}>{VERDICT_LABEL[verdict]}</Text>
    </View>
  );
}

/** A transcript line's words, with the words a check quotes underlined
    (in the verdict's colour where the platform draws one: iOS, web). */
export function MarkedLine({ text, checks, style }: { text: string; checks: FactCheck[]; style: TextStyle }) {
  const ranges = checks
    .map((c) => ({ c, r: quoteRange(text, c.quote) }))
    .filter((x): x is { c: FactCheck; r: { start: number; end: number } } => !!x.r)
    .sort((a, b) => a.r.start - b.r.start);
  if (!ranges.length) return <Text style={style}>{text}</Text>;
  const parts: React.ReactNode[] = [];
  let at = 0;
  for (const { c, r } of ranges) {
    if (r.start < at) continue;
    parts.push(text.slice(at, r.start));
    parts.push(
      <Text key={c.id} style={{ textDecorationLine: "underline", textDecorationStyle: "dotted", textDecorationColor: VERDICT_COLOR[c.verdict] }}>
        {text.slice(r.start, r.end)}
      </Text>
    );
    at = r.end;
  }
  parts.push(text.slice(at));
  return <Text style={style}>{parts}</Text>;
}

/** Under the transcript line it was said in: the verdict, why, and the
    pages it rests on, as plain text on the page. */
export function InlineCheck({ check }: { check: FactCheck }) {
  const color = VERDICT_COLOR[check.verdict];
  return (
    <View style={{ marginTop: 6 }}>
      <Text style={{ color: "#b4b4be", fontFamily: fonts.body, fontSize: 12.5, lineHeight: 18 }}>
        <Text style={{ color, fontFamily: fonts.bold }}>● {VERDICT_LABEL[check.verdict]}</Text>
        {"  "}
        {check.explanation ?? check.claim}
      </Text>
      {check.sources.map((s) => (
        <Pressable key={s.url} onPress={() => void Linking.openURL(s.url).catch(() => undefined)} accessibilityRole="link" hitSlop={4} style={({ pressed }) => ({ marginTop: 3, opacity: pressed ? 0.6 : 1 })}>
          <Text numberOfLines={1} style={{ color: "#8fb8ff", fontFamily: fonts.medium, fontSize: 12.5 }}>{s.title}</Text>
        </Pressable>
      ))}
    </View>
  );
}

function Sources({ check }: { check: FactCheck }) {
  if (!check.sources.length) return null;
  return (
    <View style={{ gap: 6, marginTop: 8 }}>
      {check.sources.map((s) => (
        <Pressable key={s.url} onPress={() => void Linking.openURL(s.url).catch(() => undefined)} accessibilityRole="link" hitSlop={4} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 6, opacity: pressed ? 0.6 : 1 })}>
          <Ionicons name="link-outline" size={13} color="#8fb8ff" />
          <Text numberOfLines={1} style={{ flexShrink: 1, color: "#8fb8ff", fontFamily: fonts.medium, fontSize: 12.5 }}>{s.title}</Text>
          <Text numberOfLines={1} style={{ color: "#6b6b78", fontFamily: fonts.body, fontSize: 11.5 }}>{hostOf(s.url)}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export const FACT_CHECK_NOTE = "Checked by AI against Wikipedia, from a transcript that can mishear what was said. It can be wrong.";

/** Over the picture, top left, while its moment plays: the verdict and
    the claim. A tap opens the list at it; the cross hides it. The page
    under the video never moves for it. */
export function FactCheckCard({ check, speaker, onOpen, onClose, wide }: { check: FactCheck; speaker: string; onOpen: () => void; onClose: () => void; wide?: boolean }) {
  return (
    <Pressable
      onPress={onOpen}
      accessibilityRole="button"
      accessibilityLabel={`Fact check, ${speaker}: ${check.claim.replace(/[.!?]+$/, "")}. ${VERDICT_LABEL[check.verdict]}.`}
      accessibilityHint="Shows why, and the sources"
      /* Inline it has to clear the play button in the middle of a
         phone-wide video (a 390-wide phone: 219 high, the button's top at
         81): two lines of claim and nothing more. */
      style={{ width: wide ? 380 : undefined, maxWidth: "100%", borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: "#2c2c34", backgroundColor: "#0b0b0d", paddingHorizontal: 10, paddingTop: wide ? 8 : 6, paddingBottom: wide ? 9 : 6 }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <VerdictPill verdict={check.verdict} />
        <Text style={{ flex: 1, color: "#8b8b94", fontFamily: fonts.semi, fontSize: 10.5, letterSpacing: 1 }}>FACT CHECK</Text>
        <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Hide this fact check" style={{ width: 22, height: 22, alignItems: "center", justifyContent: "center" }}>
          <Ionicons name="close" size={16} color="#9a9aa6" />
        </Pressable>
      </View>
      <Text numberOfLines={2} style={{ color: "#f0f0f2", fontFamily: fonts.medium, fontSize: wide ? 13 : 12.5, lineHeight: wide ? 17.5 : 16, marginTop: wide ? 6 : 4 }}>{check.claim}</Text>
    </Pressable>
  );
}

/** One check in the list; the time jumps there. */
export function FactCheckRow({ check, speaker, time, current, onSeek, onLayout }: { check: FactCheck; speaker: string; time: string; current: boolean; onSeek?: () => void; onLayout?: (y: number, h: number) => void }) {
  return (
    <View
      onLayout={(e) => onLayout?.(e.nativeEvent.layout.y, e.nativeEvent.layout.height)}
      style={{ paddingVertical: 11, paddingHorizontal: 12, borderLeftWidth: 2, borderLeftColor: current ? colors.yellow : "transparent", borderBottomWidth: StyleSheet.hairlineWidth, borderColor: "#1f1f26" }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <VerdictPill verdict={check.verdict} />
        <View style={{ flex: 1 }} />
        <Pressable onPress={onSeek} disabled={!onSeek} accessibilityRole="button" accessibilityLabel={`Jump to ${time}`} hitSlop={6} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 4, height: 24, paddingHorizontal: 9, borderRadius: 999, backgroundColor: onSeek ? (pressed ? "#26262e" : "#1c1c22") : "transparent" })}>
          {onSeek && <Ionicons name="play" size={10} color="#c9c9d4" />}
          <Text style={{ color: onSeek ? "#c9c9d4" : "#7f7f89", fontFamily: fonts.body, fontSize: 11.5, fontVariant: ["tabular-nums"] }}>{time}</Text>
        </Pressable>
      </View>
      <Text style={{ color: "#f0f0f2", fontFamily: fonts.semi, fontSize: 13.5, lineHeight: 19, marginTop: 8 }}>{check.claim}</Text>
      {!!check.quote && (
        <Text style={{ color: "#9a9aa6", fontFamily: fonts.body, fontSize: 12.5, lineHeight: 18, marginTop: 5 }}>
          <Text style={{ color: "#c9c9d4", fontFamily: fonts.semi }}>{speaker}</Text>, as transcribed: “{check.quote}”
        </Text>
      )}
      {check.explanation && <Text style={{ color: "#e5e5ec", fontFamily: fonts.body, fontSize: 13, lineHeight: 19, marginTop: 7 }}>{check.explanation}</Text>}
      <Sources check={check} />
    </View>
  );
}
