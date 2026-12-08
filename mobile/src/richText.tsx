/* Post and comment text: the site's markdown (components/community/
   RichText.tsx, GFM) — bold, italics, strikethrough, code, superscript,
   spoilers that open on a tap, with links and @mentions in the site's
   blue — read block by block: headings at their sizes, lists bulleted or
   numbered, quotes with their bar, code blocks in a box that scrolls
   sideways, tables in rows and columns (sideways too when wide), rules.
   Before, only paragraphs and inline marks came through: tables, code
   blocks, headings, superscripts and numbered lists written on the site
   showed as raw marks (FEATURE-PARITY.md). A link to one of AgoraSphere's
   own pages opens that screen; any other opens in the in-app browser; a
   mention opens the person. */
import { Fragment, useState, type ReactNode } from "react";
import { ScrollView, StyleSheet, Text, View, type StyleProp, type TextStyle } from "react-native";
import { router } from "expo-router";
import { openLink } from "./siteLinks";
import { colors, fonts } from "./theme";

const INLINE = new RegExp(
  [
    String.raw`\*\*[^*\n]+\*\*`,
    String.raw`(?<!\w)__[^_\n]+__(?!\w)`,
    String.raw`\*[^*\n]+\*`,
    String.raw`(?<!\w)_[^_\n]+_(?!\w)`,
    String.raw`~~[^~\n]+~~`,
    "`[^`\\n]+`",
    String.raw`\[[^\]\n]+\]\([^)\s]+\)`,
    String.raw`>![^\n]+?!<`,
    String.raw`https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"]`,
    String.raw`(?<![\w/@])@[A-Za-z0-9_]{1,20}(?![\w@])`,
    /* Superscript, the composer's ^(words) or ^word. */
    String.raw`\^\([^)\n]+\)`,
    String.raw`\^[^\s^()]+`,
  ].join("|"),
  "g",
);

export const LINK_STYLE: TextStyle = { color: colors.blueText, textDecorationLine: "underline" };
export const MENTION_STYLE: TextStyle = { color: colors.blueText, fontFamily: fonts.semi };

/* Marks dropped, whitespace folded: the one-line preview of a body.
   Emphasis goes by its pairs, so a name like @jo_ann keeps its underscore. */
export function plainPreview(md: string | null | undefined): string {
  if (!md) return "";
  return md
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/`+/g, "")
    .replace(/^\s{0,3}(#{1,6}|>(?!!)|[-*+]|\d+\.)\s+/gm, "")
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/(?<!\w)__([^_\n]+)__(?!\w)/g, "$1")
    .replace(/\*([^*\n]+)\*/g, "$1")
    .replace(/(?<!\w)_([^_\n]+)_(?!\w)/g, "$1")
    .replace(/~~([^~\n]+)~~/g, "$1")
    .replace(/\^\(([^)\n]*)\)/g, "$1")
    .replace(/^\s*\|?(\s*:?-{2,}:?\s*\|)+\s*:?-*:?\s*$/gm, "")
    .replace(/\|/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function Spoiler({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Text
      onPress={open ? undefined : () => setOpen(true)}
      accessibilityRole={open ? undefined : "button"}
      accessibilityLabel={open ? undefined : "Spoiler, tap to reveal"}
      style={open ? { backgroundColor: "#1f1f26" } : { backgroundColor: "#34343d", color: "transparent" }}
    >
      {text}
    </Text>
  );
}

function openMention(name: string) {
  router.push({ pathname: "/u/[username]", params: { username: name } });
}

/** One line of markdown as pieces — for callers that own their own
    <Text> (the home notice, which clamps its own lines). */
export function inlineRich(text: string, key: string): ReactNode[] {
  return inline(text, key);
}

function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let i = 0;
  for (const m of text.matchAll(INLINE)) {
    const start = m.index ?? 0;
    if (start > last) out.push(<Fragment key={`${key}-t${i++}`}>{text.slice(last, start)}</Fragment>);
    const tok = m[0];
    if (tok.startsWith("**") || tok.startsWith("__")) out.push(<Text key={`${key}-b${i++}`} style={{ fontFamily: fonts.bold }}>{tok.slice(2, -2)}</Text>);
    else if (tok.startsWith("~~")) out.push(<Text key={`${key}-s${i++}`} style={{ textDecorationLine: "line-through" }}>{tok.slice(2, -2)}</Text>);
    else if (tok.startsWith("`")) out.push(<Text key={`${key}-c${i++}`} style={{ fontFamily: "Menlo", fontSize: 12, color: colors.gold }}>{tok.slice(1, -1)}</Text>);
    else if (tok.startsWith("[")) {
      const cut = tok.indexOf("](");
      const label = tok.slice(1, cut);
      const href = tok.slice(cut + 2, -1);
      /* Only http(s) links survive, as on the site; anything else is its label. */
      if (/^https?:\/\//i.test(href)) out.push(<Text key={`${key}-l${i++}`} style={LINK_STYLE} onPress={() => void openLink(href)} accessibilityRole="link">{label}</Text>);
      else out.push(<Fragment key={`${key}-l${i++}`}>{label}</Fragment>);
    } else if (tok.startsWith(">!")) out.push(<Spoiler key={`${key}-x${i++}`} text={tok.slice(2, -2)} />);
    else if (tok.startsWith("http")) out.push(<Text key={`${key}-u${i++}`} style={LINK_STYLE} onPress={() => void openLink(tok)} accessibilityRole="link">{tok}</Text>);
    else if (tok.startsWith("@")) out.push(<Text key={`${key}-m${i++}`} style={MENTION_STYLE} onPress={() => openMention(tok.slice(1))} accessibilityRole="link">{tok}</Text>);
    /* A phone's text has no raised baseline: smaller, as close as it gets. */
    else if (tok.startsWith("^")) out.push(<Text key={`${key}-p${i++}`} style={{ fontSize: 10 }}>{tok.startsWith("^(") ? tok.slice(2, -1) : tok.slice(1)}</Text>);
    else out.push(<Text key={`${key}-i${i++}`} style={{ fontStyle: "italic" }}>{tok.slice(1, -1)}</Text>);
    last = start + tok.length;
  }
  if (last < text.length) out.push(<Fragment key={`${key}-t${i++}`}>{text.slice(last)}</Fragment>);
  return out;
}

/* ── Blocks ── */
type Block =
  | { kind: "para"; lines: string[] }
  | { kind: "heading"; level: number; text: string }
  | { kind: "list"; items: { mark: string; text: string }[] }
  | { kind: "quote"; lines: string[] }
  | { kind: "code"; text: string }
  | { kind: "table"; head: string[]; rows: string[][] }
  | { kind: "rule" };

const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const ITEM = /^\s{0,3}([-*+]|\d{1,9}[.)])\s+(.*)$/;
const QUOTE = /^\s{0,3}>(?!!)\s?(.*)$/;
const TABLE_RULE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const cells = (line: string) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
const startsBlock = (line: string, next: string | undefined) =>
  FENCE.test(line) || HEADING.test(line) || RULE.test(line) || ITEM.test(line) || QUOTE.test(line) || (line.includes("|") && !!next && TABLE_RULE.test(next));

function readBlocks(md: string): Block[] {
  const lines = md.replace(/\r/g, "").replace(/!\[[^\]]*\]\([^)]*\)/g, "").split("\n");
  const out: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    const fence = line.match(FENCE);
    if (fence) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence[1])) body.push(lines[i++]);
      i++;
      out.push({ kind: "code", text: body.join("\n") });
      continue;
    }
    const h = line.match(HEADING);
    if (h) { out.push({ kind: "heading", level: h[1].length, text: h[2] }); i++; continue; }
    if (RULE.test(line)) { out.push({ kind: "rule" }); i++; continue; }
    if (line.includes("|") && i + 1 < lines.length && TABLE_RULE.test(lines[i + 1])) {
      const head = cells(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) rows.push(cells(lines[i++]));
      out.push({ kind: "table", head, rows });
      continue;
    }
    if (ITEM.test(line)) {
      const items: { mark: string; text: string }[] = [];
      while (i < lines.length && lines[i].trim()) {
        const m = lines[i].match(ITEM);
        if (m) items.push({ mark: /\d/.test(m[1]) ? m[1].replace(")", ".") : "•", text: m[2] });
        else if (items.length && !startsBlock(lines[i], lines[i + 1])) items[items.length - 1].text += " " + lines[i].trim();
        else break;
        i++;
      }
      out.push({ kind: "list", items });
      continue;
    }
    if (QUOTE.test(line)) {
      const q: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i])) q.push(lines[i++].match(QUOTE)![1]);
      out.push({ kind: "quote", lines: q });
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && (para.length === 0 || !startsBlock(lines[i], lines[i + 1]))) para.push(lines[i++]);
    out.push({ kind: "para", lines: para });
  }
  return out;
}

const HEADING_SCALE = [1.45, 1.25, 1.1, 1, 1, 1];

export function RichText({ text, style, numberOfLines }: { text: string | null | undefined; style?: StyleProp<TextStyle>; numberOfLines?: number }) {
  if (!text) return null;
  if (numberOfLines) {
    return <Text numberOfLines={numberOfLines} style={style}>{inline(plainPreview(text), "p")}</Text>;
  }
  const flat = StyleSheet.flatten(style) ?? {};
  const size = flat.fontSize ?? 13.5;
  const { marginTop: _top, marginBottom: _bottom, ...textStyle } = flat;
  const lines = (ls: string[], key: string) => ls.map((l, li) => (
    <Fragment key={li}>
      {li > 0 ? "\n" : null}
      {inline(l, `${key}-${li}`)}
    </Fragment>
  ));
  return (
    <>
      {readBlocks(text).map((b, bi) => {
        const gap = bi > 0 ? { marginTop: 10 } : _top !== undefined ? { marginTop: _top as number } : null;
        const key = String(bi);
        switch (b.kind) {
          case "para":
            return <Text key={key} style={[textStyle, gap]}>{lines(b.lines, key)}</Text>;
          case "heading": {
            const scale = HEADING_SCALE[b.level - 1];
            return <Text key={key} accessibilityRole="header" style={[textStyle, gap, { fontFamily: fonts.bold, fontSize: Math.round(size * scale * 10) / 10, lineHeight: Math.round(size * scale * 1.35) }]}>{inline(b.text, key)}</Text>;
          }
          case "list":
            return (
              <View key={key} style={[gap, { gap: 4 }]}>
                {b.items.map((it, ii) => (
                  <View key={ii} style={{ flexDirection: "row", gap: 8 }}>
                    <Text style={[textStyle, { minWidth: it.mark === "•" ? 10 : 18, textAlign: "right" }]}>{it.mark}</Text>
                    <Text style={[textStyle, { flex: 1 }]}>{inline(it.text, `${key}-${ii}`)}</Text>
                  </View>
                ))}
              </View>
            );
          case "quote":
            return (
              <View key={key} style={[gap, { borderLeftWidth: 3, borderColor: "#3a3a44", paddingLeft: 10 }]}>
                <Text style={[textStyle, { color: "#a9a9b4" }]}>{lines(b.lines, key)}</Text>
              </View>
            );
          case "code":
            return (
              <ScrollView key={key} horizontal showsHorizontalScrollIndicator={false} style={[gap, { borderRadius: 8, backgroundColor: "#0b0b0d", borderWidth: StyleSheet.hairlineWidth, borderColor: "#2c2c34" }]} contentContainerStyle={{ padding: 10 }}>
                <Text selectable style={{ fontFamily: "Menlo", fontSize: 12, lineHeight: 17, color: "#e6e6ee" }}>{b.text}</Text>
              </ScrollView>
            );
          case "table": {
            const cols = b.head.length;
            const widths = b.head.map((_, c) => Math.max(70, Math.min(220, 16 + 7.2 * Math.max(...[b.head, ...b.rows].map((r) => (r[c] ?? "").length)))));
            return (
              <ScrollView key={key} horizontal showsHorizontalScrollIndicator={false} style={gap}>
                <View style={{ borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, borderColor: "#2c2c34", overflow: "hidden" }}>
                  {[b.head, ...b.rows].map((row, ri) => (
                    <View key={ri} style={{ flexDirection: "row", backgroundColor: ri === 0 ? "#141418" : ri % 2 ? "#0b0b0d" : "#0f0f12", borderTopWidth: ri ? StyleSheet.hairlineWidth : 0, borderColor: "#2c2c34" }}>
                      {Array.from({ length: cols }, (_, c) => (
                        <View key={c} style={{ width: widths[c], paddingVertical: 6, paddingHorizontal: 8, borderLeftWidth: c ? StyleSheet.hairlineWidth : 0, borderColor: "#2c2c34" }}>
                          <Text style={[textStyle, { fontSize: size - 1, lineHeight: Math.round((size - 1) * 1.4) }, ri === 0 && { fontFamily: fonts.bold }]}>{inline(row[c] ?? "", `${key}-${ri}-${c}`)}</Text>
                        </View>
                      ))}
                    </View>
                  ))}
                </View>
              </ScrollView>
            );
          }
          case "rule":
            return <View key={key} style={[gap, { height: StyleSheet.hairlineWidth, backgroundColor: "#2c2c34", marginVertical: 4 }]} />;
        }
      })}
    </>
  );
}
