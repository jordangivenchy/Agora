/* The phone composer from the site (components/community/PostComposer.tsx,
   CommentSheet.tsx): a sheet over the keyboard, a line naming what it
   answers, the text — a title line too for posts — then the row of GIF,
   picture, emoji and Aa for
   the formatting strip; the community's tags and, for a verified
   account, the conversation people can queue into; a clip riding along
   from its page. Typing @ offers people (search_mention_users, as the
   site's editor does). The same sheet edits a post's text.

   It comes and goes the way the app's other sheets do (sheetModal.tsx):
   ComposerSheet is the composer as a sheet of its own; ComposerPanel is
   the panel alone, for a sheet that shows something first and hands over
   to it (Write a post, create.tsx: where it goes, then the composer).

   Every kind is the create sheets' form (sheetParts.tsx; Jordan,
   2026-12-06: "make the write a post sheet match too", then "make the
   write a comment sheet match too"): the handle, a large title and a
   round ×, filled fields, tags and queue topics as chips, the Queue as a
   switch, and the tools over a wide yellow button at the foot. A post
   takes nearly the whole height; a comment only what it needs. */
import { useEffect, useMemo, useRef, useState } from "react";
import { Image, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Pressable } from "./pressable";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { supabase } from "./supabase";
import { KeyboardLift, SheetModal } from "./sheetModal";
import { EmojiPicker } from "./emojiPicker";
import { GifPicker, giphyEnabled } from "./gifPicker";
import { pickImage, uploadPostImage, type PickedImage } from "./postImages";
import { fetchTags, type Tag } from "./communities";
import { Avatar } from "./avatar";
import { VerifiedMark } from "./verifiedMark";
import { TOPICS } from "./topics";
import { cleanTextError, BODY_MIN, NAME_MIN } from "./cleanText";
import { colors, fonts } from "./theme";
import { Box, DIM, ErrorBox, FIELD, FOCUS_EDGE, Grabber, Group, Note, Pill, SHEET, SHEET_STYLE, SheetHeader, TEXT, Toggle, YellowButton } from "./sheetParts";

export const POST_TITLE_MAX = 200;
export const POST_BODY_MAX = 10000;
export const TOPIC_QUEUE_KEYS = new Set(["politics-law", "politics-ethics", "sports", "culture", "economics", "science-tech", "foreign-policy", "philosophy"]);
export type TopicDraft = { on: boolean; question: string; topicKey: string };
export const EMPTY_TOPIC: TopicDraft = { on: false, question: "", topicKey: "politics-law" };
export interface ComposerResult { title: string; body: string; imageUrl: string | null; tagId: string | null; topic: TopicDraft | null }
export interface ComposeClip { id: string; title: string; duration: string | null }

type MentionUser = { id: string; username: string; display_name: string | null; avatar_url: string | null };

export interface ComposerProps {
  /** "edit": a post's text only, prefilled, saved in place. */
  kind: "post" | "comment" | "edit";
  initialBody?: string;
  /** For replies: the line under the buttons, e.g. the comment answered. */
  context?: string | null;
  /** Who is answered ("@name"), bold before the context, with their verified mark. */
  contextName?: string | null;
  /** Posts: the community whose tags to offer. */
  communityId?: string | null;
  userId: string | null;
  /** Verified accounts: the post can carry a conversation people queue into. */
  canAttachTopic?: boolean;
  clip?: ComposeClip | null;
  onClose: () => void;
  /** Resolves to an error to show, or null when it went through. */
  onSubmit: (input: ComposerResult) => Promise<string | null>;
}

export function ComposerSheet({ open, ...props }: ComposerProps & { open: boolean }) {
  /* Empty fields at every opening, even one that catches the last still leaving. */
  const [run, setRun] = useState({ open, n: 0 });
  if (run.open !== open) setRun({ open, n: open ? run.n + 1 : run.n });
  /* What it showed stays while it leaves: callers clear what it answers as they close it. */
  const held = useRef(props);
  if (open) held.current = props;
  return (
    <SheetModal open={open} onClose={props.onClose} scrim="rgba(0,0,0,0.78)">
      <ComposerPanel key={run.n} {...(open ? props : held.current)} />
    </SheetModal>
  );
}

/* The panel fills the sheet's space from the foot up, so the keyboard can
   be measured against the screen and the panel kept clear of it (and of
   the status bar, giving up height before it would run under either). */
export function ComposerPanel({ kind, initialBody, context, contextName, communityId, userId, canAttachTopic, clip, onClose, onSubmit }: ComposerProps) {
  const insets = useSafeAreaInsets();
  const [title, setTitle] = useState(clip?.title ?? "");
  const [body, setBody] = useState(initialBody ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attach, setAttach] = useState<PickedImage | null>(null);
  const [gif, setGif] = useState<string | null>(null);
  const [picker, setPicker] = useState<null | "emoji" | "gif">(null);
  const [format, setFormat] = useState(false);
  const [tags, setTags] = useState<Tag[]>([]);
  const [tagId, setTagId] = useState<string | null>(null);
  const [topic, setTopic] = useState<TopicDraft>(EMPTY_TOPIC);
  const [sel, setSel] = useState({ start: 0, end: 0 });
  const bodyRef = useRef<TextInput>(null);
  const [mentions, setMentions] = useState<MentionUser[]>([]);
  /* Which field has the caret: its edge lights. */
  const [focus, setFocus] = useState<null | "title" | "body" | "question">(null);

  /* The @name being typed right before the caret, as the site's editor
     finds it: at the start or after anything but a word character or a
     slash, so an email address never asks. */
  const mentionAt = useMemo(() => {
    if (!userId) return null;
    const m = /(^|[^\w/])@([A-Za-z0-9_]{1,20})$/.exec(body.slice(0, sel.start));
    return m ? { query: m[2], start: sel.start - m[2].length - 1 } : null;
  }, [body, sel.start, userId]);
  const mentionQuery = mentionAt?.query ?? null;
  useEffect(() => {
    if (!mentionQuery) { setMentions([]); return; }
    let live = true;
    const t = setTimeout(() => {
      void supabase.rpc("search_mention_users", { p_query: mentionQuery, p_limit: 5 }).then(({ data }) => {
        if (live) setMentions((data ?? []) as MentionUser[]);
      });
    }, 180);
    return () => { live = false; clearTimeout(t); };
  }, [mentionQuery]);
  const pickMention = (u: MentionUser) => {
    if (!mentionAt) return;
    const end = mentionAt.start + 1 + mentionAt.query.length;
    const caret = mentionAt.start + u.username.length + 2;
    setBody(body.slice(0, mentionAt.start) + "@" + u.username + " " + body.slice(end));
    setSel({ start: caret, end: caret });
    setMentions([]);
    requestAnimationFrame(() => bodyRef.current?.setSelection(caret, caret));
  };
  useEffect(() => {
    if (kind !== "post" || !communityId) { setTags([]); return; }
    void fetchTags(supabase, communityId).then(setTags);
  }, [kind, communityId]);

  const max = kind === "comment" ? 4000 : POST_BODY_MAX;
  const canSend = !busy && (kind === "post" ? !!title.trim() : kind === "edit" ? true : !!body.trim() || !!attach || !!gif) && body.length <= max;
  const insert = (s: string, wrap?: string, close?: string) => {
    setBody((cur) => {
      const start = Math.min(sel.start, cur.length), end = Math.min(sel.end, cur.length);
      const picked = cur.slice(start, end);
      const piece = wrap ? `${wrap}${picked || s}${close ?? wrap}` : s;
      return cur.slice(0, start) + piece + cur.slice(end);
    });
  };
  const send = async () => {
    if (!canSend) return;
    const issue = (kind === "post" ? cleanTextError(title.trim(), NAME_MIN) : null) ?? cleanTextError(body, BODY_MIN);
    if (issue) { setError(issue); return; }
    setBusy(true);
    setError(null);
    let imageUrl: string | null = gif;
    if (attach) {
      if (!userId) { setBusy(false); setError("Sign in first."); return; }
      try { imageUrl = await uploadPostImage(userId, attach); } catch (e) { setBusy(false); setError(e instanceof Error ? e.message : "Image upload failed."); return; }
    }
    const err = await onSubmit({ title: title.trim(), body: body.trim(), imageUrl, tagId, topic: topic.on ? topic : null });
    setBusy(false);
    if (err) setError(err);
    else onClose();
  };
  const attachPhoto = async () => {
    try { const img = await pickImage(); if (img) { setAttach(img); setGif(null); } }
    catch (e) { setError(e instanceof Error ? e.message : "Couldn't pick a picture."); }
  };
  /* Every kind is the create sheets' form (sheetParts.tsx). A post (or a
     post's edit) takes nearly the whole height; a comment is only as tall
     as it needs, over the keyboard, as the invite-code sheet is. */
  const compact = kind === "comment";
  const tool = (label: React.ReactNode, onPress: () => void, on: boolean, name: string) => (
    <Pressable onPress={onPress} hitSlop={6} accessibilityLabel={name} style={{ height: 38, minWidth: 38, paddingHorizontal: 6, alignItems: "center", justifyContent: "center", borderRadius: 19, backgroundColor: on ? "#26262e" : "transparent" }}>{label}</Pressable>
  );
  const fmt = (label: string, run: () => void) => (
    <Pressable key={label} onPress={run} style={({ pressed }) => ({ height: 32, paddingHorizontal: 12, borderRadius: 16, justifyContent: "center", backgroundColor: pressed ? "#202027" : "#24242b" })}>
      <Text style={{ color: "#e8e8ee", fontFamily: fonts.semi, fontSize: 13 }}>{label}</Text>
    </Pressable>
  );
  const sheetTitle = kind === "post" ? (clip ? "Post clip" : "New post") : kind === "edit" ? "Edit post" : contextName ? "Reply" : "Comment";
  const sendLabel = busy ? (kind === "edit" ? "Saving…" : "Sending…") : kind === "post" ? "Post" : kind === "edit" ? "Save" : contextName ? "Reply" : "Comment";
  /* Under the title: what it answers — the community, the post, or the
     comment with its author first ("@name" bold, with their mark). */
  const sub = context ? (contextName ? <><Text style={{ color: "#f2f2f6", fontFamily: fonts.bold }}>{contextName}<VerifiedMark inline username={contextName} size={13} />{"  "}</Text>{context}</> : context) : undefined;
  const formatStrip = format && (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
      {fmt("B", () => insert("bold", "**"))}
      {fmt("I", () => insert("italic", "_"))}
      {fmt("S", () => insert("struck", "~~"))}
      {fmt("Code", () => insert("code", "`"))}
      {fmt("Quote", () => insert("\n> "))}
      {fmt("• List", () => insert("\n- "))}
      {fmt("1. List", () => insert("\n1. "))}
      {fmt("Link", () => insert("[text](https://)"))}
      {fmt("Spoiler", () => insert("spoiler", ">!", "!<"))}
      {/* As the site's editor writes them (richText.tsx reads them back). */}
      {fmt("Heading", () => insert("\n## "))}
      {fmt("x²", () => insert("note", "^(", ")"))}
      {fmt("Code block", () => insert("code", "\n```\n", "\n```\n"))}
      {fmt("Table", () => insert("\n| Column | Column |\n|---|---|\n| | |\n"))}
    </View>
  );
  const bodyPlaceholder = kind === "post" ? (clip ? "Say something about the clip. @ to mention someone" : "Say more. @ to mention someone") : kind === "edit" ? "Text. @ to mention someone" : "Take the floor. @ to mention someone";
  const bodyField = (
    <TextInput
      ref={bodyRef}
      value={body}
      onChangeText={setBody}
      onSelectionChange={(e) => setSel(e.nativeEvent.selection)}
      onFocus={() => setFocus("body")}
      onBlur={() => setFocus(null)}
      placeholder={bodyPlaceholder}
      placeholderTextColor={DIM}
      autoFocus={kind !== "post" || !!clip}
      multiline
      maxLength={max}
      style={{ minHeight: compact ? 104 : 140, maxHeight: compact ? 200 : 260, paddingHorizontal: 14, paddingTop: 13, paddingBottom: 13, borderRadius: 14, backgroundColor: FIELD, borderWidth: 1, borderColor: focus === "body" ? FOCUS_EDGE : "transparent", color: TEXT, fontFamily: fonts.body, fontSize: 15.5, lineHeight: 21, textAlignVertical: "top" }}
    />
  );

  return (
    <>
      {/* As Start a discussion's sheet: the keyboard lifts the sheet's
          floor and the form gives up height, the header and the button
          staying on screen; the keyboard covers the home indicator's share. */}
      <KeyboardLift cover pointerEvents="box-none" style={{ flex: 1 }}>
        <View pointerEvents="box-none" style={{ flex: 1, justifyContent: "flex-end" }}>
          <View style={[SHEET_STYLE, compact ? { flexShrink: 1 } : { flex: 1 }, { marginTop: insets.top + 10 }]}>
            <Grabber />
            <SheetHeader title={sheetTitle} sub={sub} onClose={onClose} />
            <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 4, paddingBottom: compact ? 14 : 18, gap: compact ? 14 : 18 }}>
              {error && <ErrorBox>{error}</ErrorBox>}
              {kind === "post" && (
                <Group label="Title">
                  <TextInput
                    value={title}
                    onChangeText={(t) => setTitle(t.slice(0, POST_TITLE_MAX))}
                    onFocus={() => setFocus("title")}
                    onBlur={() => setFocus(null)}
                    placeholder="What's it about?"
                    placeholderTextColor={DIM}
                    autoFocus={!clip}
                    maxLength={POST_TITLE_MAX}
                    style={{ minHeight: 50, paddingHorizontal: 14, paddingVertical: 13, borderRadius: 14, backgroundColor: FIELD, borderWidth: 1, borderColor: focus === "title" ? FOCUS_EDGE : "transparent", color: TEXT, fontFamily: fonts.title, fontSize: 17 }}
                  />
                </Group>
              )}
              {/* A comment is the one field, so it needs no label. */}
              {compact ? <View>{formatStrip}{bodyField}</View> : <Group label="Text" optional={kind === "post"}>{formatStrip}{bodyField}</Group>}
              {body.length > max * 0.9 && <Text style={{ color: body.length > max ? "#e26b6b" : DIM, fontFamily: fonts.body, fontSize: 11, marginTop: -6 }}>{body.length.toLocaleString()} / {max.toLocaleString()}</Text>}
              {clip && (
                <View style={{ flexDirection: "row", alignItems: "center", gap: 9, alignSelf: "flex-start", paddingVertical: 6, paddingLeft: 7, paddingRight: 12, borderRadius: 14, backgroundColor: FIELD }}>
                  <View style={{ width: 28, height: 28, borderRadius: 8, backgroundColor: colors.yellow, alignItems: "center", justifyContent: "center" }}><Ionicons name="play" size={11} color={colors.ink} /></View>
                  <View style={{ minWidth: 0 }}>
                    <Text numberOfLines={1} style={{ color: colors.text, fontFamily: fonts.semi, fontSize: 12.5 }}>{clip.title}</Text>
                    <Text style={{ color: DIM, fontFamily: fonts.body, fontSize: 11 }}>Clip{clip.duration ? ` · ${clip.duration}` : ""} · attached to this post</Text>
                  </View>
                </View>
              )}
              {(attach || gif) && (
                <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                  <Image source={{ uri: attach?.uri ?? gif ?? undefined }} style={{ height: 84, width: 126, borderRadius: 12 }} resizeMode="cover" />
                  <Pressable onPress={() => { setAttach(null); setGif(null); }} hitSlop={8} accessibilityLabel="Remove the picture" style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: "#1c1c22", alignItems: "center", justifyContent: "center" }}><Ionicons name="close" size={12} color="rgba(238,238,245,0.6)" /></Pressable>
                </View>
              )}
              {tags.length > 0 && (
                <Group label="Tag" optional>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                    {tags.map((t) => {
                      const on = tagId === t.id;
                      return (
                        <Pill key={t.id} on={on} onPress={() => setTagId(on ? null : t.id)}>
                          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: t.color || "#8a8a96" }} />
                          <Text style={{ color: on ? "#111" : TEXT, fontFamily: fonts.semi, fontSize: 13.5 }}>{t.name}</Text>
                        </Pill>
                      );
                    })}
                  </View>
                </Group>
              )}
              {kind === "post" && canAttachTopic && (
                <Box>
                  <Toggle label="Attach a Queue" value={topic.on} onChange={(on) => setTopic({ ...topic, on, question: topic.question || title })} />
                  <Note>Readers can queue into a conversation from your post; the next two in line get matched into a live room.</Note>
                  {topic.on && (
                    <View style={{ gap: 10, marginTop: 12 }}>
                      <TextInput
                        value={topic.question}
                        onChangeText={(t) => setTopic({ ...topic, question: t.slice(0, 200) })}
                        onFocus={() => setFocus("question")}
                        onBlur={() => setFocus(null)}
                        placeholder="The question to talk over (5–200 characters)"
                        placeholderTextColor={DIM}
                        maxLength={200}
                        style={{ minHeight: 46, paddingHorizontal: 12, paddingVertical: 12, borderRadius: 12, backgroundColor: SHEET, borderWidth: 1, borderColor: focus === "question" ? FOCUS_EDGE : "transparent", color: TEXT, fontFamily: fonts.body, fontSize: 14.5 }}
                      />
                      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                        {TOPICS.filter((x) => TOPIC_QUEUE_KEYS.has(x.key)).map((x) => {
                          const on = topic.topicKey === x.key;
                          return (
                            <Pill key={x.key} on={on} onPress={() => setTopic({ ...topic, topicKey: x.key })}>
                              <Ionicons name={x.icon} size={15} color={on ? "#111" : x.color} />
                              <Text style={{ color: on ? "#111" : TEXT, fontFamily: fonts.semi, fontSize: 13.5 }}>{x.label}</Text>
                            </Pill>
                          );
                        })}
                      </View>
                    </View>
                  )}
                </Box>
              )}
            </ScrollView>
            {mentions.length > 0 && (
              <View accessibilityLabel="People to mention" style={{ paddingVertical: 4, paddingHorizontal: 16, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.hairline }}>
                {mentions.map((u) => (
                  <Pressable key={u.id} onPress={() => pickMention(u)} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 7, paddingHorizontal: 4, borderRadius: 8, backgroundColor: pressed ? "#26262e" : "transparent" })}>
                    <Avatar url={u.avatar_url} name={u.username} size={22} />
                    <Text style={{ color: "#eeeef5", fontFamily: fonts.semi, fontSize: 13 }}>@{u.username}</Text>
                    <VerifiedMark id={u.id} username={u.username} size={13} style={{ marginLeft: -4 }} />
                    {!!u.display_name?.trim() && <Text numberOfLines={1} style={{ flex: 1, color: DIM, fontFamily: fonts.body, fontSize: 12 }}>{u.display_name}</Text>}
                  </Pressable>
                ))}
              </View>
            )}
            {/* The foot: what you can add, then the wide button. */}
            <View style={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: insets.bottom + 14, gap: 10, borderTopWidth: 1, borderTopColor: "rgba(255,255,255,0.06)", backgroundColor: SHEET }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 4, marginLeft: -6 }}>
                {giphyEnabled && kind !== "edit" && tool(<Text style={{ color: "rgba(255,255,255,0.7)", fontFamily: fonts.bold, fontSize: 11, letterSpacing: 0.5 }}>GIF</Text>, () => setPicker("gif"), false, "GIF")}
                {kind !== "edit" && tool(<Ionicons name="image-outline" size={22} color="rgba(255,255,255,0.7)" />, () => void attachPhoto(), false, "Add a picture")}
                {tool(<Ionicons name="happy-outline" size={22} color="rgba(255,255,255,0.7)" />, () => setPicker("emoji"), false, "Emoji")}
                <View style={{ width: 1, height: 20, backgroundColor: "#2a2a34", marginHorizontal: 6 }} />
                {tool(<Text style={{ color: format ? colors.yellow : "rgba(255,255,255,0.7)", fontFamily: fonts.bold, fontSize: 14 }}>Aa</Text>, () => setFormat((f) => !f), format, "Formatting")}
              </View>
              <YellowButton label={sendLabel} disabled={!canSend} onPress={() => void send()} />
            </View>
          </View>
        </View>
      </KeyboardLift>
      <EmojiPicker open={picker === "emoji"} onClose={() => setPicker(null)} onPick={(e) => { insert(e); setPicker(null); }} />
      <GifPicker open={picker === "gif"} onClose={() => setPicker(null)} onPick={(u) => { setGif(u); setAttach(null); }} />
    </>
  );
}
