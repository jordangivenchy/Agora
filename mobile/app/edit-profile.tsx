/* Edit profile, the site's modal as a screen (components/
   EditProfileModal.tsx): the photo and the banner from the library or
   the camera, cropped by the picker and resized here, up to the avatars
   bucket; display name, the @handle with its availability check and
   its 7-day cooldown, the bio, up to five social links; saved through
   update_profile and update_profile_extras.

   It comes up as the create sheets do (sheetParts.tsx; Jordan,
   2026-12-06: "make the edit profile sheet match too"): over the page it
   was opened from, nearly the full height, with the handle, a large
   title and a round ×; the banner across the top with the photo over its
   corner, both tapped to change; labelled filled fields; and a wide
   yellow Save at the foot. It is still its own route (/edit-profile), a
   see-through modal that draws its own scrim and slides its sheet up. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Image, Keyboard, ScrollView, Text, TextInput, View, useWindowDimensions } from "react-native";
import Reanimated, { Easing, interpolate, runOnJS, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { KeyboardLift } from "../src/sheetModal";
import { useRevealField } from "../src/revealField";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Pressable } from "../src/pressable";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { supabase } from "../src/supabase";
import { useSession } from "../src/session";
import { bumpMe } from "../src/me";
import { ActionSheet, type SheetAction } from "../src/actionSheet";
import { BIO_MAX, DISPLAY_NAME_MAX, MAX_SOCIAL_LINKS, USERNAME_REGEX, findBlockedTerm, friendlyProfileError, normalizeBio, normalizeDisplayName, normalizeSocialLink, normalizeUsername } from "../src/profileText";
import { LoadingLine } from "../src/sky";
import { fonts } from "../src/theme";
import { DIM, ErrorBox, FIELD, FOCUS_EDGE, Grabber, Group, SHEET, SHEET_STYLE, SheetHeader, TEXT, YellowButton } from "../src/sheetParts";

const AVAILABILITY_DEBOUNCE_MS = 450;
const COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;
const NEW_ACCOUNT_GRACE_MS = 60 * 60 * 1000;

interface Row { username: string; display_name: string | null; avatar_url: string | null; bio: string | null; banner_url: string | null; social_links: unknown; username_changed_at: string | null; created_at: string }

/* The picker crops (square for the photo, 3:1 for the banner); the
   manipulator brings the result down to size as a JPEG. */
async function pickImage(kind: "avatar" | "banner", fromCamera: boolean): Promise<{ uri: string } | { error: string } | null> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const ImagePicker = require("expo-image-picker") as typeof import("expo-image-picker");
  const perm = fromCamera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) return { error: fromCamera ? "Allow camera access in Settings to take a photo." : "Allow photo access in Settings to pick a picture." };
  const opts = { allowsEditing: true, aspect: (kind === "avatar" ? [1, 1] : [3, 1]) as [number, number], quality: 1 };
  const res = fromCamera ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync({ ...opts, mediaTypes: ["images"] });
  if (res.canceled || !res.assets?.[0]) return null;
  const asset = res.assets[0];
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { manipulateAsync, SaveFormat } = require("expo-image-manipulator") as typeof import("expo-image-manipulator");
  const resize = kind === "avatar" ? { width: 512, height: 512 } : { width: Math.min(1600, asset.width || 1600) };
  const out = await manipulateAsync(asset.uri, [{ resize }], { compress: 0.88, format: SaveFormat.JPEG });
  return { uri: out.uri };
}

async function upload(uri: string, path: string): Promise<string> {
  const buf = await (await fetch(uri)).arrayBuffer();
  const { error } = await supabase.storage.from("avatars").upload(path, buf, { upsert: true, cacheControl: "3600", contentType: "image/jpeg" });
  if (error) throw new Error("Upload failed: " + error.message);
  return supabase.storage.from("avatars").getPublicUrl(path).data.publicUrl;
}

export default function EditProfile() {
  const { session } = useSession();
  const uid = session?.user.id ?? null;
  const [row, setRow] = useState<Row | null>(null);
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [bio, setBio] = useState("");
  const [avatarUrl, setAvatarUrl] = useState("");
  const [bannerUrl, setBannerUrl] = useState("");
  const [links, setLinks] = useState<string[]>([]);
  const [uploading, setUploading] = useState<"avatar" | "banner" | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sheet, setSheet] = useState<"avatar" | "banner" | null>(null);
  const [availability, setAvailability] = useState<"idle" | "checking" | "ok" | "taken" | "invalid">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const [focus, setFocus] = useState<string | null>(null);
  /* A field the keyboard would cover scrolls into sight once it is up, as New community's do (revealField.ts). */
  const scrollRef = useRef<ScrollView>(null);
  const nameRef = useRef<TextInput>(null);
  const handleRef = useRef<TextInput>(null);
  const bioRef = useRef<TextInput>(null);
  /* One box per link field, kept from render to render. */
  const linkBoxes = useRef<Array<{ current: TextInput | null }>>([]);
  const linkBox = (i: number) => (linkBoxes.current[i] ??= { current: null });
  const reveal = useRevealField(scrollRef);

  /* In and out: the scrim fades while the sheet rises (sheetModal.tsx's
     timing); leaving plays it back, then the route goes. */
  /* Reanimated, at the phone's 120 Hz (sheetModal.tsx has why). */
  const t = useSharedValue(0);
  const leaving = useRef(false);
  useEffect(() => {
    t.value = withTiming(1, { duration: 250, easing: Easing.bezier(0.25, 0.46, 0.45, 0.94) });
  }, [t]);
  const goBack = () => router.back();
  const leave = () => {
    if (leaving.current) return;
    leaving.current = true;
    Keyboard.dismiss();
    t.value = withTiming(0, { duration: 180, easing: Easing.in(Easing.quad) }, () => { runOnJS(goBack)(); });
  };
  const scrimStyle = useAnimatedStyle(() => ({ opacity: t.value }));
  const sheetStyle = useAnimatedStyle(() => ({ transform: [{ translateY: interpolate(t.value, [0, 1], [height, 0]) }] }));

  useEffect(() => {
    if (!uid) return;
    let on = true;
    void supabase.from("users").select("username, display_name, avatar_url, bio, banner_url, social_links, username_changed_at, created_at").eq("id", uid).maybeSingle().then(({ data }) => {
      if (!on || !data) return;
      const r = data as Row;
      setRow(r);
      setUsername(r.username || "");
      setDisplayName(r.display_name || "");
      setBio(r.bio || "");
      setAvatarUrl(r.avatar_url || "");
      setBannerUrl(r.banner_url || "");
      setLinks(Array.isArray(r.social_links) ? r.social_links.filter((l: unknown): l is string => typeof l === "string") : []);
    });
    return () => { on = false; };
  }, [uid]);

  const cooldownUntil = (() => {
    if (!row?.username_changed_at) return null;
    const changed = new Date(row.username_changed_at).getTime();
    const created = row.created_at ? new Date(row.created_at).getTime() : 0;
    if (Date.now() - created < NEW_ACCOUNT_GRACE_MS) return null;
    const until = changed + COOLDOWN_MS;
    return until > Date.now() ? new Date(until) : null;
  })();
  const usernameLocked = !!cooldownUntil;

  useEffect(() => {
    if (!row || usernameLocked) return;
    if (timer.current) clearTimeout(timer.current);
    const trimmed = normalizeUsername(username);
    if (trimmed === row.username.toLowerCase()) { setAvailability("idle"); return; }
    if (!USERNAME_REGEX.test(trimmed)) { setAvailability("invalid"); return; }
    setAvailability("checking");
    timer.current = setTimeout(async () => {
      const { data, error: e } = await supabase.rpc("check_username_available", { p_username: trimmed });
      if (e) { setAvailability("invalid"); return; }
      setAvailability(data ? "ok" : "taken");
    }, AVAILABILITY_DEBOUNCE_MS);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [username, row, usernameLocked]);

  async function change(kind: "avatar" | "banner", fromCamera: boolean) {
    if (!uid) return;
    setError(null);
    try {
      const picked = await pickImage(kind, fromCamera);
      if (!picked) return;
      if ("error" in picked) { setError(picked.error); return; }
      setUploading(kind);
      if (kind === "avatar") setAvatarUrl(await upload(picked.uri, `${uid}/${Date.now()}.jpg`));
      else setBannerUrl(`${await upload(picked.uri, `${uid}/banner.jpg`)}?v=${Date.now()}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't change the picture.");
    } finally {
      setUploading(null);
    }
  }

  const displayNameBlocked = findBlockedTerm(displayName) !== null;
  const bioBlocked = findBlockedTerm(bio) !== null;
  const canSave = !!row && !saving && !uploading && availability !== "taken" && availability !== "invalid" && !displayNameBlocked && !bioBlocked;

  async function save() {
    if (!row || !canSave) return;
    setError(null);
    const trimmed = normalizeUsername(username);
    if (!usernameLocked && findBlockedTerm(trimmed)) { setError("Username contains a blocked term."); return; }
    if (!USERNAME_REGEX.test(trimmed)) { setError("Username must be 3–20 chars, lowercase letters, numbers, or underscores."); return; }
    setSaving(true);
    const { error: e1 } = await supabase.rpc("update_profile", {
      p_username: usernameLocked ? row.username : trimmed,
      p_avatar_url: avatarUrl,
      p_bio: normalizeBio(bio),
      p_display_name: normalizeDisplayName(displayName),
    });
    if (e1) { setSaving(false); setError(friendlyProfileError(e1.message || "") ?? "Could not save — " + e1.message); return; }
    const normalizedLinks = links.map((l) => normalizeSocialLink(l)).filter((l): l is string => l !== null).slice(0, MAX_SOCIAL_LINKS);
    const { error: e2 } = await supabase.rpc("update_profile_extras", { p_banner_url: bannerUrl, p_social_links: normalizedLinks });
    setSaving(false);
    if (e2) { setError(friendlyProfileError(e2.message || "") ?? "Could not save — " + e2.message); return; }
    bumpMe();
    leave();
  }

  const sheetActions: SheetAction[] = sheet ? [
    { label: sheet === "avatar" ? "Choose a photo" : "Choose a picture", onPress: () => void change(sheet, false) },
    { label: "Take a photo", onPress: () => void change(sheet, true) },
    ...((sheet === "avatar" ? avatarUrl : bannerUrl) ? [{ label: sheet === "avatar" ? "Remove photo" : "Remove banner", danger: true, onPress: () => (sheet === "avatar" ? setAvatarUrl("") : setBannerUrl("")) }] : []),
  ] : [];

  /* A field's look: filled, its edge lit while it has the caret, red when it holds a blocked word. */
  const field = (key: string, bad?: boolean) => ({
    minHeight: 50, paddingHorizontal: 14, paddingVertical: 13, borderRadius: 14, backgroundColor: FIELD,
    borderWidth: 1, borderColor: bad ? "#7a3535" : focus === key ? FOCUS_EDGE : "transparent",
    color: TEXT, fontFamily: fonts.body, fontSize: 15.5,
  });
  const hint = (left: ReactNode, right?: ReactNode, tone?: string) => (
    <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 10, marginTop: 6 }}>
      <Text style={{ flex: 1, color: tone ?? DIM, fontFamily: fonts.body, fontSize: 12.5, lineHeight: 17 }}>{left}</Text>
      {right}
    </View>
  );
  const count = (n: number, max: number, blocked: boolean) => (
    <Text style={{ color: blocked ? "#fca5a5" : n >= max ? "#fbbf24" : DIM, fontFamily: fonts.body, fontSize: 12.5 }}>{n}/{max}</Text>
  );
  const handleNote = usernameLocked ? `Locked. You can change it again on ${cooldownUntil!.toLocaleDateString(undefined, { month: "long", day: "numeric" })}.`
    : availability === "checking" ? "Checking…"
    : availability === "ok" ? "✓ Available"
    : availability === "taken" ? "Already taken"
    : availability === "invalid" ? "3–20 characters: a–z, 0–9 and underscores"
    : "Your @handle. You can change it once every 7 days.";
  const handleTone = availability === "ok" ? "#22c55e" : availability === "taken" || availability === "invalid" ? "#fca5a5" : undefined;
  const AVATAR = 84;

  return (
    <View style={{ flex: 1 }}>
      <Reanimated.View style={[{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, backgroundColor: "rgba(0,0,0,0.78)" }, scrimStyle]}>
        <Pressable quiet onPress={leave} accessibilityLabel="Close" style={{ flex: 1 }} />
      </Reanimated.View>
      <KeyboardLift cover pointerEvents="box-none" style={{ flex: 1 }}>
        <Reanimated.View pointerEvents="box-none" style={[{ flex: 1, justifyContent: "flex-end" }, sheetStyle]}>
          <View style={[SHEET_STYLE, { flex: 1, marginTop: insets.top + 10 }]}>
            <Grabber />
            <SheetHeader title="Edit profile" onClose={leave} />
            {!row ? <View style={{ paddingHorizontal: 20 }}><LoadingLine /></View> : (
              <>
                <ScrollView ref={scrollRef} onScroll={reveal.onScroll} scrollEventThrottle={16} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 4, paddingBottom: 18, gap: 18 }}>
                  {error && <ErrorBox>{error}</ErrorBox>}

                  {/* The banner across the top, the photo over its lower left, as the profile shows them. */}
                  <View style={{ marginBottom: AVATAR / 2 - 6 }}>
                    <Pressable onPress={() => setSheet("banner")} disabled={!!uploading} accessibilityLabel={bannerUrl ? "Change banner" : "Add a banner"} style={({ pressed }) => ({ aspectRatio: 3, borderRadius: 14, overflow: "hidden", backgroundColor: pressed ? "#202027" : FIELD, alignItems: "center", justifyContent: "center" })}>
                      {bannerUrl ? <Image source={{ uri: bannerUrl }} style={{ width: "100%", height: "100%" }} resizeMode="cover" /> : (
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                          <Ionicons name="image-outline" size={17} color={DIM} />
                          <Text style={{ color: DIM, fontFamily: fonts.body, fontSize: 13.5 }}>{uploading === "banner" ? "Uploading…" : "Add a banner"}</Text>
                        </View>
                      )}
                      {!!bannerUrl && (
                        <View style={{ position: "absolute", top: 8, right: 8, flexDirection: "row", alignItems: "center", gap: 5, height: 28, paddingHorizontal: 10, borderRadius: 14, backgroundColor: SHEET }}>
                          <Ionicons name="camera" size={13} color={TEXT} />
                          <Text style={{ color: TEXT, fontFamily: fonts.semi, fontSize: 12 }}>{uploading === "banner" ? "Uploading…" : "Change"}</Text>
                        </View>
                      )}
                    </Pressable>
                    <Pressable onPress={() => setSheet("avatar")} disabled={!!uploading} accessibilityLabel="Change photo" style={{ position: "absolute", left: 14, bottom: -(AVATAR / 2) }}>
                      <View style={{ width: AVATAR, height: AVATAR, borderRadius: AVATAR / 2, borderWidth: 4, borderColor: SHEET, backgroundColor: "#24242b", overflow: "hidden", alignItems: "center", justifyContent: "center" }}>
                        {avatarUrl ? <Image source={{ uri: avatarUrl }} style={{ width: AVATAR - 8, height: AVATAR - 8 }} /> : <Ionicons name="person" size={30} color={DIM} />}
                        {uploading === "avatar" && (
                          <View style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, backgroundColor: SHEET, opacity: 0.7, alignItems: "center", justifyContent: "center" }}>
                            <Text style={{ color: TEXT, fontFamily: fonts.semi, fontSize: 11 }}>Uploading…</Text>
                          </View>
                        )}
                      </View>
                      <View style={{ position: "absolute", right: 0, bottom: 2, width: 28, height: 28, borderRadius: 14, backgroundColor: "#f1f1f1", borderWidth: 3, borderColor: SHEET, alignItems: "center", justifyContent: "center" }}>
                        <Ionicons name="camera" size={13} color="#111" />
                      </View>
                    </Pressable>
                  </View>

                  <Group label="Display name">
                    <TextInput ref={nameRef} value={displayName} onChangeText={(v) => setDisplayName(v.slice(0, DISPLAY_NAME_MAX))} onFocus={() => { setFocus("name"); reveal.focused(nameRef); }} onBlur={() => { setFocus(null); reveal.blurred(nameRef); setDisplayName((v) => normalizeDisplayName(v)); }} maxLength={DISPLAY_NAME_MAX} placeholder="e.g. Jordan J." placeholderTextColor={DIM} style={field("name", displayNameBlocked)} />
                    {hint(displayNameBlocked ? "Display name contains a blocked term" : "Shown next to your @handle. Change it anytime.", count(displayName.length, DISPLAY_NAME_MAX, displayNameBlocked), displayNameBlocked ? "#fca5a5" : undefined)}
                  </Group>

                  <Group label="Username">
                    <View>
                      <Text style={{ position: "absolute", left: 14, top: 14, color: DIM, fontFamily: fonts.medium, fontSize: 15.5, zIndex: 1 }}>@</Text>
                      <TextInput ref={handleRef} value={username} editable={!usernameLocked} onChangeText={(v) => setUsername(v.toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 20))} onFocus={() => { setFocus("handle"); reveal.focused(handleRef); }} onBlur={() => { setFocus(null); reveal.blurred(handleRef); }} autoCapitalize="none" autoCorrect={false} placeholder="your_handle" placeholderTextColor={DIM} style={[field("handle"), { paddingLeft: 32, opacity: usernameLocked ? 0.55 : 1 }]} />
                      {usernameLocked && <Ionicons name="lock-closed-outline" size={15} color={DIM} style={{ position: "absolute", right: 14, top: 17 }} />}
                    </View>
                    {hint(handleNote, undefined, handleTone)}
                  </Group>

                  <Group label="Bio" optional>
                    <TextInput ref={bioRef} value={bio} onChangeText={(v) => setBio(v.slice(0, BIO_MAX))} onFocus={() => { setFocus("bio"); reveal.focused(bioRef); }} onBlur={() => { setFocus(null); reveal.blurred(bioRef); setBio((v) => normalizeBio(v)); }} maxLength={BIO_MAX} multiline placeholder="Tell people something about you…" placeholderTextColor={DIM} style={[field("bio", bioBlocked), { minHeight: 104, lineHeight: 21, textAlignVertical: "top" }]} />
                    {hint(bioBlocked ? "Bio contains a blocked term" : "", count(bio.length, BIO_MAX, bioBlocked), bioBlocked ? "#fca5a5" : undefined)}
                  </Group>

                  <Group label="Links" optional>
                    <View style={{ gap: 8 }}>
                      {links.map((link, i) => {
                        const invalid = link.trim() !== "" && normalizeSocialLink(link) === null;
                        return (
                          <View key={i} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                            <TextInput ref={(el) => { linkBox(i).current = el; }} value={link} onChangeText={(v) => setLinks((prev) => prev.map((l, j) => (j === i ? v.slice(0, 200) : l)))} onFocus={() => { setFocus(`link${i}`); reveal.focused(linkBox(i)); }} onBlur={() => { setFocus(null); reveal.blurred(linkBox(i)); }} autoCapitalize="none" autoCorrect={false} keyboardType="url" placeholder="instagram.com/your_handle" placeholderTextColor={DIM} style={[field(`link${i}`, invalid), { flex: 1 }]} />
                            <Pressable onPress={() => setLinks((prev) => prev.filter((_, j) => j !== i))} accessibilityLabel="Remove link" style={({ pressed }) => ({ width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: pressed ? "#26262d" : "#1c1c22" })}>
                              <Ionicons name="close" size={16} color="#d6d6de" />
                            </Pressable>
                          </View>
                        );
                      })}
                      {links.length < MAX_SOCIAL_LINKS && (
                        <Pressable onPress={() => setLinks((prev) => [...prev, ""])} style={({ pressed }) => ({ alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 6, height: 38, paddingHorizontal: 14, borderRadius: 19, backgroundColor: pressed ? "#202027" : "#24242b" })}>
                          <Ionicons name="add" size={16} color={TEXT} />
                          <Text style={{ color: TEXT, fontFamily: fonts.semi, fontSize: 13.5 }}>Add link</Text>
                        </Pressable>
                      )}
                    </View>
                    {hint(`Up to ${MAX_SOCIAL_LINKS}, https only.`)}
                  </Group>
                </ScrollView>
                <View style={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: insets.bottom + 14, borderTopWidth: 1, borderTopColor: "rgba(255,255,255,0.06)", backgroundColor: SHEET }}>
                  <YellowButton label={saving ? "Saving…" : "Save"} disabled={!canSave} onPress={() => void save()} />
                </View>
              </>
            )}
          </View>
        </Reanimated.View>
      </KeyboardLift>
      <ActionSheet open={!!sheet} title={sheet === "avatar" ? "Profile photo" : "Banner"} onClose={() => setSheet(null)} actions={sheetActions} />
    </View>
  );
}
