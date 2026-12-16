"use client";

/* Creating a post is its own screen, Reddit-style: a centred card on
   desktop, a full-screen sheet on phones (sized to the visual viewport
   so nothing hides behind the keyboard). Community (when composing from
   All), title, then the formatting row above a text area that fills the
   rest; tags and the attachment ride underneath. The page owns the
   draft and the send; this owns the frame.

   Editing a post opens the same screen with what you wrote in it
   (mode "edit"): every field changes the same way it was first filled. */

import { useEffect, useRef, useState, type ComponentProps, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/components/icons";
import EmojiPicker from "@/components/EmojiPicker";
import GifPicker from "@/components/community/GifPicker";
import CommunityPicker from "@/components/community/CommunityPicker";
import { TagChip } from "@/components/community/PostCard";
import VideoAttachment from "@/components/community/VideoAttachment";
import RichEditor, { type RichEditorHandle } from "@/components/community/RichEditor";
import useEscapeClose from "@/lib/useEscapeClose";
import { useVisualViewport } from "@/lib/media";
import { errorNote, fieldStyle, modalCard, modalClose, modalOverlay, modalTitle, pillDark, pillYellow } from "@/components/messages/groups";
import type { PostVideo } from "@/lib/videos/usePostVideo";
import { TOPICS } from "@/types/database";
import { EMPTY_TOPIC, TOPIC_QUEUE_KEYS, type TopicDraft } from "@/lib/postTopics";

export const POST_TITLE_MAX = 200;
export const POST_BODY_MAX = 10000;

type PickerCommunities = ComponentProps<typeof CommunityPicker>["communities"];

export default function PostComposer({
  pickCommunity,
  title,
  onTitle,
  body,
  onBody,
  tags,
  tagId,
  onTagId,
  imagePreview,
  gifUrl,
  onPickImage,
  onGif,
  busy,
  error,
  canSubmit,
  giphyEnabled,
  mentions,
  maxLength,
  onSubmit,
  onClose,
  clip,
  clipShape = null,
  canAttachTopic,
  topic,
  onTopic,
  mode = "new",
  lockedTitle = false,
  attachments = true,
  video = null,
}: {
  /** "edit": the post is being changed, not written — Save, not Post. */
  mode?: "new" | "edit";
  /** A repost's title is its original's: shown, not editable. */
  lockedTitle?: boolean;
  /** False where the post can't carry a picture of its own (a repost). */
  attachments?: boolean;
  /** The post's own video (lib/videos/usePostVideo), where one can be added. */
  video?: PostVideo | null;
  /** Verified accounts: the post can carry a conversation people queue into. */
  canAttachTopic?: boolean;
  topic?: TopicDraft;
  onTopic?: (next: TopicDraft) => void;
  /** A clip riding along with the post (the clip page's "Post to
      community"): shown as a fixed attachment under the text. */
  clip?: { title: string; duration: string | null } | null;
  /** Whether that clip goes in wide or as its upright video, where it can
      have one; `made`: the upright video exists, so it can be chosen. */
  clipShape?: { tall: boolean; made: boolean; onChange: (tall: boolean) => void } | null;
  /** Shown when composing from All: which community this goes to. */
  pickCommunity: { communities: PickerCommunities; value: string; onChange: (id: string) => void } | null;
  title: string;
  onTitle: (title: string) => void;
  body: string;
  onBody: (markdown: string) => void;
  tags: { id: string; name: string; color: string | null }[];
  tagId: string;
  onTagId: (id: string) => void;
  imagePreview: string | null;
  gifUrl: string | null;
  onPickImage: (file: File | null) => void;
  onGif: (url: string | null) => void;
  busy: boolean;
  error: string | null;
  canSubmit: boolean;
  giphyEnabled: boolean;
  mentions: boolean;
  maxLength: number;
  onSubmit: () => void;
  onClose: () => void;
}) {
  const editorRef = useRef<RichEditorHandle | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLInputElement | null>(null);
  const [picker, setPicker] = useState<null | "emoji" | "gif">(null);
  const [phone, setPhone] = useState(false);
  /* Phones: the sheet tracks the visual viewport so the keyboard never
     covers the bottom of it. */
  const viewport = useVisualViewport();
  const vv = phone ? viewport : null;
  /* A video on its way: the window stays, and Cancel calls off the video. */
  const working = !!video?.stage;
  const back = working ? () => video?.stop() : onClose;
  const away = working ? () => {} : onClose;
  useEscapeClose(true, away);

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 639px)");
    const apply = () => setPhone(mq.matches);
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, []);

  useEffect(() => {
    if (!phone) return;
    document.documentElement.classList.add("composer-sheet-open");
    return () => document.documentElement.classList.remove("composer-sheet-open");
  }, [phone]);

  const nearMax = body.length > maxLength * 0.9;
  const editing = mode === "edit";
  const heading = clip ? "Post clip" : editing ? "Edit post" : "New post";
  const attachment = imagePreview ?? gifUrl;

  /* A picture comes by the Photo button, by paste, or dropped anywhere on
     the window; a video by its button, or dropped. One or the other. */
  const [dropping, setDropping] = useState(false);
  const addPhoto = (file: File | null) => { onPickImage(file); onGif(null); video?.pick(null); };
  const takesVideo = !!video?.on && !clip;
  const addVideo = (file: File) => {
    if (!video || video.cant()) return;
    onPickImage(null);
    onGif(null);
    video.pick(file);
  };
  const photoIn = (data: DataTransfer | null) => Array.from(data?.files ?? []).find((f) => f.type.startsWith("image/")) ?? null;
  const onPaste = (e: React.ClipboardEvent) => {
    const file = attachments && !working ? photoIn(e.clipboardData) : null;
    /* Text copied with its own picture (from a document, a web page) is
       still text. */
    if (!file || e.clipboardData.getData("text/plain")) return;
    e.preventDefault();
    e.stopPropagation();
    addPhoto(file);
  };
  const onDrag = (e: React.DragEvent) => {
    if (!attachments || !Array.from(e.dataTransfer.types).includes("Files")) return;
    e.preventDefault();
    if (!working) setDropping(true);
  };
  const onDrop = (e: React.DragEvent) => {
    setDropping(false);
    if (!attachments || !Array.from(e.dataTransfer.types).includes("Files")) return;
    /* Any file: let go of, it would open in place of the page. */
    e.preventDefault();
    e.stopPropagation();
    if (working) return;
    const file = photoIn(e.dataTransfer);
    const film = takesVideo && !file ? Array.from(e.dataTransfer.files).find((f) => f.type.startsWith("video/")) : null;
    if (file) addPhoto(file);
    else if (film) addVideo(film);
  };

  const mediaBtn: CSSProperties = {
    display: "inline-flex", alignItems: "center", gap: 7, height: 36, padding: "0 14px", borderRadius: 999,
    background: "#000", border: "var(--edge-strong)", color: "#f5f5f0", fontFamily: "inherit", fontSize: 13, fontWeight: 600, cursor: "pointer",
  };
  const media = attachments ? (
    <span inert={working} style={{ display: "inline-flex", alignItems: "center", gap: 8, opacity: working ? 0.45 : 1 }}>
      <button type="button" onClick={() => fileRef.current?.click()} style={mediaBtn}>
        <Icon name="image" size={16} /> {imagePreview ? "Change photo" : "Photo"}
      </button>
      {takesVideo && (
        <button type="button" onClick={() => { if (!video.cant()) videoRef.current?.click(); }} style={mediaBtn}>
          <Icon name="video" size={16} /> {video.picked || video.kept ? "Change video" : "Video"}
        </button>
      )}
      {giphyEnabled && (
        <span className="relative inline-block cm-popover-host">
          <button type="button" onClick={() => setPicker(picker === "gif" ? null : "gif")} aria-expanded={picker === "gif"} style={mediaBtn}>GIF</button>
          {picker === "gif" && (
            <GifPicker
              placement="above"
              onPick={(u) => {
                onGif(u);
                onPickImage(null);
                video?.pick(null);
                setPicker(null);
              }}
              onClose={() => setPicker(null)}
            />
          )}
        </span>
      )}
    </span>
  ) : null;

  const ready = canSubmit && !video?.reading;
  const submitBtn = (compact: boolean) => (
    <button
      type="button"
      onClick={onSubmit}
      disabled={!ready}
      style={{
        ...pillYellow,
        height: compact ? 32 : 36,
        padding: compact ? "0 14px" : "0 18px",
        opacity: ready ? 1 : 0.45,
        cursor: ready ? "pointer" : "default",
      }}
    >
      {busy ? (editing ? "Saving…" : "Posting…") : editing ? "Save" : "Post"}
    </button>
  );

  const cardStyle: CSSProperties = phone
    ? {
        ...modalCard,
        padding: "0 16px",
        boxShadow: "none",
        ...(vv ? { top: vv.top, height: vv.height, bottom: "auto" } : {}),
      }
    : { ...modalCard, maxWidth: 640, height: "min(720px, 92vh)", padding: "18px 22px 18px" };

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[1200] flex items-center justify-center p-5 crm-overlay"
      style={modalOverlay}
      onClick={away}
    >
      <div
        role="dialog"
        aria-label={heading}
        className="w-full composer-sheet"
        style={dropping ? { ...cardStyle, border: "1px solid #ffb700" } : cardStyle}
        onClick={(e) => e.stopPropagation()}
        onPasteCapture={onPaste}
        onDragOver={onDrag}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false); }}
        onDropCapture={onDrop}
      >
        {/* Header */}
        {phone ? (
          <div style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 56, flexShrink: 0 }}>
            <button
              type="button"
              onClick={back}
              className="cursor-pointer"
              style={{ background: "none", border: "none", padding: "6px 0", color: "rgba(238,238,245,0.7)", fontSize: 15, fontFamily: "inherit" }}
            >
              Cancel
            </button>
            <span style={{ ...modalTitle, fontSize: 16, flex: 1, textAlign: "center" }}>{heading}</span>
            {submitBtn(true)}
          </div>
        ) : (
          <div className="flex items-center justify-between" style={{ marginBottom: 12, flexShrink: 0 }}>
            <h2 style={modalTitle}>{heading}</h2>
            <button type="button" onClick={back} aria-label={working ? "Stop the video" : "Close"} style={modalClose}>
              <Icon name="x" size={14} />
            </button>
          </div>
        )}

        {/* What has been written holds still while its video goes up. */}
        <div inert={working} style={{ display: "contents" }}>
        {pickCommunity && (
          <div style={{ marginBottom: 10, flexShrink: 0 }}>
            <CommunityPicker
              communities={pickCommunity.communities}
              value={pickCommunity.value}
              onChange={pickCommunity.onChange}
            />
          </div>
        )}

        {/* Title */}
        <div style={{ display: "flex", alignItems: "center", gap: 8, borderBottom: "var(--edge)", marginBottom: 10, flexShrink: 0 }}>
          {lockedTitle ? (
            <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2, padding: "6px 0 10px" }}>
              <span style={{ color: "rgba(245,245,240,0.75)", fontSize: 18, fontWeight: 700, fontFamily: "'Space Grotesk', sans-serif" }}>{title}</span>
              <span style={{ fontSize: 12, color: "rgba(238,238,245,0.5)" }}>A repost keeps the original&apos;s title. Your take is yours to change.</span>
            </span>
          ) : (
          <input
            className="composer-title"
            value={title}
            onChange={(e) => onTitle(e.target.value.slice(0, POST_TITLE_MAX))}
            placeholder="Title"
            maxLength={POST_TITLE_MAX}
            autoFocus={!phone}
            aria-label="Title"
            style={{
              flex: 1,
              minWidth: 0,
              background: "none",
              border: "none",
              outline: "none",
              color: "#f5f5f0",
              fontSize: 20,
              fontWeight: 700,
              fontFamily: "'Space Grotesk', sans-serif",
              letterSpacing: "-0.01em",
              padding: "6px 0 10px",
            }}
          />
          )}
          {!lockedTitle && title.length > POST_TITLE_MAX - 40 && (
            <span style={{ fontSize: 11, color: title.length >= POST_TITLE_MAX ? "#e26b6b" : "rgba(238,238,245,0.5)", flexShrink: 0 }}>
              {title.length} / {POST_TITLE_MAX}
            </span>
          )}
        </div>

        {/* Formatting row above the text; the text fills whatever is left */}
        <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
          <RichEditor
            ref={editorRef}
            frameless
            value={body}
            onChange={onBody}
            placeholder={clip ? "Say something about the clip (optional — @ to mention someone)" : "Text (optional — @ to mention someone)"}
            mentions={mentions}
            onEmoji={() => setPicker(picker === "emoji" ? null : "emoji")}
            trailing={
              <span className="relative inline-block cm-popover-host shrink-0" style={{ alignSelf: "stretch" }}>
                {picker === "emoji" && (
                  <EmojiPicker
                    align="right"
                    onPick={(e) => editorRef.current?.insertText(e)}
                    onClose={() => setPicker(null)}
                  />
                )}
              </span>
            }
          />
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              /* Closed without a choice: what was there stays. */
              if (e.target.files?.[0]) addPhoto(e.target.files[0]);
              e.target.value = "";
            }}
          />
          <input
            ref={videoRef}
            type="file"
            accept="video/*"
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.[0]) addVideo(e.target.files[0]);
              e.target.value = "";
            }}
          />
        </div>

        {canAttachTopic && onTopic && (() => {
          const t = topic ?? EMPTY_TOPIC;
          return (
            <div style={{ display: "flex", flexDirection: "column", gap: 8, padding: "10px 0 2px", flexShrink: 0 }}>
              <label style={{ display: "inline-flex", alignItems: "flex-start", gap: 8, cursor: "pointer", fontSize: 12.5, color: "#eeeef5", alignSelf: "flex-start" }}>
                <input
                  type="checkbox"
                  checked={t.on}
                  onChange={(e) => onTopic({ ...t, on: e.target.checked, question: t.question || title })}
                  style={{ accentColor: "#ffb700", marginTop: 2 }}
                />
                <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <Icon name="swords" size={13} style={{ color: "#ffb700" }} />
                    Attach a Queue
                  </span>
                  <span style={{ fontSize: 11.5, color: "rgba(238,238,245,0.5)", lineHeight: 1.4 }}>
                    Readers can queue into a conversation from your post; the next two in line get matched into a live room.
                  </span>
                </span>
              </label>
              {t.on && (
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <input
                    value={t.question}
                    onChange={(e) => onTopic({ ...t, question: e.target.value.slice(0, 200) })}
                    placeholder="The question to take sides on (5–200 characters)"
                    maxLength={200}
                    aria-label="Conversation question"
                    style={{ ...fieldStyle, flex: "1 1 260px", minWidth: 0 }}
                  />
                  <select
                    value={t.topicKey}
                    onChange={(e) => onTopic({ ...t, topicKey: e.target.value })}
                    aria-label="Field"
                    style={{ ...fieldStyle, flex: "0 0 auto", width: "auto" }}
                  >
                    {TOPICS.filter((x) => TOPIC_QUEUE_KEYS.has(x.key)).map((x) => (
                      <option key={x.key} value={x.key}>{x.label}</option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          );
        })()}

        {tags.length > 0 && (
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", padding: "10px 0 2px", flexShrink: 0 }}>
            <span style={{ fontSize: 11, color: "rgba(238,238,245,0.5)" }}>Tag:</span>
            {tags.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => onTagId(t.id)}
                className="cursor-pointer bg-transparent border-none p-0"
                style={{ opacity: tagId && tagId !== t.id ? 0.45 : 1 }}
              >
                <TagChip name={t.name} color={t.color} />
              </button>
            ))}
          </div>
        )}

        </div>

        {clip && (
          <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "8px 10px", padding: "8px 0 2px", flexShrink: 0, minWidth: 0 }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 9, padding: "6px 12px 6px 7px", borderRadius: 10, background: "#000", border: "var(--edge-strong)", maxWidth: "100%", minWidth: 0 }}>
              <span style={{ width: 28, height: 28, borderRadius: 8, background: "#ffb700", color: "#1a0e00", display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                <Icon name="play" size={11} strokeWidth={0} style={{ fill: "currentColor", marginLeft: 1 }} />
              </span>
              <span style={{ minWidth: 0, display: "flex", flexDirection: "column", lineHeight: 1.3 }}>
                <span style={{ fontSize: 12.5, fontWeight: 600, color: "#f5f5f0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{clip.title}</span>
                <span style={{ fontSize: 11, color: "rgba(238,238,245,0.5)" }}>Clip{clip.duration ? ` · ${clip.duration}` : ""} · attached to this post</span>
              </span>
            </span>
            {clipShape && (
              <span role="radiogroup" aria-label="How the clip shows in the post" style={{ display: "inline-flex", gap: 6 }}>
                {([false, true] as const).map((tall) => {
                  const on = clipShape.tall === tall;
                  const off = tall && !clipShape.made;
                  return (
                    <button
                      key={String(tall)}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      disabled={off}
                      onClick={() => clipShape.onChange(tall)}
                      title={off ? "Make the vertical video on the clip's page first" : undefined}
                      style={{
                        display: "inline-flex", alignItems: "center", gap: 7, height: 34, padding: "0 13px", borderRadius: 999,
                        background: "#000", border: on ? "1px solid #ffb700" : "var(--edge-strong)", color: on ? "#ffb700" : "#e5e5ec",
                        fontFamily: "inherit", fontSize: 12.5, fontWeight: 600, cursor: off ? "default" : "pointer", opacity: off ? 0.5 : 1,
                      }}
                    >
                      <span aria-hidden style={{ width: tall ? 8 : 14, height: tall ? 14 : 8, borderRadius: 2, border: "1.5px solid currentColor" }} />
                      {tall ? "Vertical" : "Wide"}
                    </button>
                  );
                })}
              </span>
            )}
            {clipShape && !clipShape.made && (
              <span style={{ flexBasis: "100%", fontSize: 11.5, color: "rgba(238,238,245,0.5)" }}>
                To post it tall, press “Vertical video” on the clip&apos;s page first.
              </span>
            )}
          </div>
        )}

        {attachment && (
          <div style={{ display: "flex", alignItems: "flex-start", gap: 10, padding: "8px 0 2px", flexShrink: 0 }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={attachment} alt="The picture in this post" style={{ height: phone ? 110 : 150, maxWidth: "80%", borderRadius: 12, objectFit: "cover", display: "block", border: "var(--edge)" }} />
            <button
              type="button"
              onClick={() => {
                onPickImage(null);
                onGif(null);
              }}
              aria-label="Remove the picture"
              style={{ ...modalClose, width: 26, height: 26, borderRadius: 999 }}
            >
              <Icon name="x" size={12} />
            </button>
          </div>
        )}

        {video && <VideoAttachment video={video} small={phone} />}

        {(error ?? video?.problem) && <p role="alert" style={{ ...errorNote, marginTop: 8, flexShrink: 0 }}>{error ?? video?.problem}</p>}

        {/* Desktop footer. Phones post from the header. */}
        {!phone && (
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 10, flexShrink: 0 }}>
            {media}
            {nearMax && (
              <span style={{ fontSize: 11, color: body.length > maxLength ? "#e26b6b" : "rgba(238,238,245,0.5)" }}>
                {body.length.toLocaleString()} / {maxLength.toLocaleString()}
              </span>
            )}
            <span style={{ flex: 1 }} />
            <button type="button" onClick={back} style={{ ...pillDark, height: 36 }}>
              Cancel
            </button>
            {submitBtn(false)}
          </div>
        )}
        {phone && nearMax && (
          <span style={{ fontSize: 11, padding: "4px 0 8px", color: body.length > maxLength ? "#e26b6b" : "rgba(238,238,245,0.5)", flexShrink: 0 }}>
            {body.length.toLocaleString()} / {maxLength.toLocaleString()}
          </span>
        )}
        {phone && <div style={{ padding: media ? "8px 0 calc(10px + env(safe-area-inset-bottom))" : "8px 0 0", flexShrink: 0 }}>{media}</div>}
      </div>
    </div>,
    document.body
  );
}
