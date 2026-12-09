# AgoraSphere phone app: intro and hand-over for Josh

Written 9 December 2026 against `jordan/dev` at `6f0b554`. It covers what the app is, what you need before you start, how to build and run it, how the code is laid out, the rules Jordan has set for it, where it stands, and the traps that have already cost time.

Where something was only ever done on Jordan's Mac, or was never tested, this says so.

---

## 1. The short version

- **What it is.** `mobile/` is an Expo SDK 57 app (React Native 0.86.3, React 19.2, expo-router). It uses the same Supabase project and the same website API as agorasphere.net. iOS only so far.
- **How far along.** 116 commits since 12 September 2026. Almost everything the website does, the app does natively: sign-in, home, feed, communities, threads, live rooms, recordings, clips, messages, notifications in the app, search, profiles, settings, moderation.
- **How people get it today.** By hand. It is not in TestFlight or the App Store. Each phone's copy is built on a Mac, signed with a free Apple account, and stops opening after 7 days.
- **The biggest blocker is not code.** Phone alerts, Sign in with Apple, links that open the app, and TestFlight all wait on a paid Apple Developer account (section 9).
- **Your first day.** Tick off section 2 with Jordan, then do sections 3 and 4.

---

## 2. What you need from Jordan before you start

I can't see who has access to what, so treat this as a checklist to go through together.

| You need | What for | When |
|---|---|---|
| Push access to `github.com/jordangivenchy/Agora` | The code. The repo is public and you already have a branch there (`josh/stage-redesign`). | Day one |
| Four public settings for `mobile/.env.local` | The Supabase address and public key, the LiveKit address, and the site address. They ship inside the app, but we keep them out of the repo. | Day one |
| The beta master code | A build that talks to the live site stops at "Enter your beta key". Get the code from Jordan directly. Never write it in a file that is committed. | Day one |
| Your own AgoraSphere account, and a second one | Calls, messages and follows need two people. Ask Jordan whether yours should be verified (only verified accounts can create a community) or a moderator. | Day one |
| Supabase project membership | Tables, row rules, logs, and the list of allowed sign-in redirects. | First time a feature needs a database change |
| LiveKit Cloud project access | Rooms, recorders, call logs. | First call problem |
| The site's own settings file (root `.env.local`) | Only to run the website on your Mac. It holds server secrets: get it over a private channel and never commit it. | If you run the site locally |
| Vercel project access | Site deploys and their settings. | If you change site routes the app calls |
| A seat on the company's Apple Developer team | Does not exist yet (section 9). Until then you sign with your own Apple ID. | Later |

---

## 3. Set up your Mac

These versions are the ones on Jordan's Mac, where everything below has worked:

- Xcode 26.6, with an iOS 26 simulator (we use iPhone 17 Pro)
- Node 24.14 (React Native accepts `^20.19.4 || ^22.13.0 || ^24.3.0`)
- CocoaPods 1.17 from Homebrew (`brew install cocoapods`)
- The app's lowest supported iOS is 16.4. Liquid Glass only shows on iOS 26.

### Steps

1. **Check the tools.**
   ```bash
   xcodebuild -version        # 26 or newer
   xcode-select -p            # must point inside /Applications/Xcode.app
   xcodebuild -runFirstLaunch
   ```
   If the iOS platform is missing: `xcodebuild -downloadPlatform iOS` (about 8.5 GB).

2. **Get the code and install both sets of packages.**
   ```bash
   git clone https://github.com/jordangivenchy/Agora.git
   cd Agora
   git checkout jordan/dev
   npm install
   cd mobile
   npm install
   ```
   The root `npm install` is not optional. The app draws the website's 3D stage, and that needs `three` from the root `node_modules`.

   Never run `npm install --legacy-peer-deps` in `mobile/`. It removes packages the native build needs (Reanimated, Worklets and Gesture Handler arrive as automatic peers and are not listed in `package.json`).

3. **Settings.** Create `mobile/.env.local` (git-ignored) from `mobile/.env.example` and fill in the four values from Jordan:
   ```
   EXPO_PUBLIC_SUPABASE_URL=
   EXPO_PUBLIC_SUPABASE_ANON_KEY=
   EXPO_PUBLIC_LIVEKIT_URL=
   EXPO_PUBLIC_SITE_ORIGIN=https://agorasphere.net
   ```
   - These are read when the JavaScript is bundled, not when the app runs. Change one and you must bundle again.
   - A Release build also reads `mobile/.env.production.local`, and that file wins. Jordan keeps the live site address there and a local address in `.env.local`.
   - Optional: `EXPO_PUBLIC_GIPHY_KEY` turns on the GIF picker. `EXPO_PUBLIC_SAMPLES=1` turns on sample states in a Release build (section 4).

4. **Generate the iOS project.** `mobile/ios` is not in the repo. This command makes it, and wipes it and makes it again every time it runs.
   ```bash
   cd mobile
   APP_BUNDLE_ID=net.agorasphere.josh npx expo prebuild --platform ios --no-install
   cd ios
   LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 pod install
   ```
   - **Use your own bundle id.** `net.agorasphere.app` is being saved for the paid company team, and an app id belongs to one Apple team for good. `net.agorasphere.dev` is Jordan's and `net.agorasphere.alan` is Alan's.
   - Without the UTF-8 locale, CocoaPods can stop with "Unicode Normalization not appropriate for ASCII-8BIT".
   - If prebuild stops to ask about uncommitted files, put `EXPO_NO_GIT_STATUS=1` in front.

5. **Signing, once, in Xcode's window.** Open `mobile/ios/AgoraSphere.xcworkspace`, select the AgoraSphere target, open Signing & Capabilities, tick "Automatically manage signing" and choose your team. Until this has been done once, `xcodebuild` tends to fail with "No Accounts". Read your team id afterwards with:
   ```bash
   defaults read com.apple.dt.Xcode IDEProvisioningTeamByIdentifier
   ```

---

## 4. Run it

### A. Release build on the simulator (the path we know works)

From `mobile/ios`:

```bash
xcodebuild -workspace AgoraSphere.xcworkspace -scheme AgoraSphere -configuration Release -destination 'platform=iOS Simulator,id=<simulator id>' -derivedDataPath build-sim ONLY_ACTIVE_ARCH=YES ARCHS=arm64 CODE_SIGNING_ALLOWED=NO build
```

```bash
xcrun simctl install booted build-sim/Build/Products/Release-iphonesimulator/AgoraSphere.app
```

```bash
xcrun simctl launch booted net.agorasphere.josh
```

- Find the simulator id with `xcrun simctl list devices`.
- Keep `ARCHS=arm64` and a named simulator. LiveKit has no Intel simulator build, so a generic destination fails.
- The first build on a new Mac is the slow one (the first phone build on Jordan's took about 15 minutes). After that, a change to JavaScript only takes about a minute, because a Release build carries its JavaScript inside it.
- There is no fast refresh on this path. Every change is a rebuild and reinstall.

### B. Development build with fast refresh

This is the loop you will want day to day: a Debug build once, then Metro serves your edits live.

```bash
cd mobile && APP_BUNDLE_ID=net.agorasphere.josh npx expo run:ios
```

or build Debug yourself and run `npm start -- --dev-client`. Keep `APP_BUNDLE_ID` in front of any Expo command that might generate or sign the project, so it can never fall back to `net.agorasphere.app`.

Be warned that this path has not been used since mid-September. On Jordan's Mac the prebuilt React Native frameworks are the Release kind, and a Debug build there fails to link. A fresh clone on your Mac may simply work. If it fails with link errors naming `Sealable` or `ShadowNode::getDebugName`, or crashes at launch in `Props::Props`, see "Mixed Debug and Release frameworks" in section 10. Getting this working for yourself is worth an early hour.

### C. Release build on your iPhone

Plug the phone in, unlock it, tap Trust, and turn on Developer Mode (Settings > Privacy & Security > Developer Mode; it appears once Xcode has seen the phone).

From `mobile/ios`:

```bash
xcodebuild -workspace AgoraSphere.xcworkspace -scheme AgoraSphere -configuration Release -sdk iphoneos -destination "platform=iOS,id=<phone UDID>" -derivedDataPath build ONLY_ACTIVE_ARCH=YES DEVELOPMENT_TEAM=<your team id> CODE_SIGN_STYLE=Automatic -allowProvisioningUpdates -allowProvisioningDeviceRegistration build
```

Check it before installing, inside `build/Build/Products/Release-iphoneos/AgoraSphere.app`:

```bash
security cms -D -i embedded.mobileprovision | plutil -extract ExpirationDate raw -
```

That prints the day the copy stops opening. Then install (the identifier comes from `xcrun devicectl list devices`, and is not the UDID):

```bash
xcrun devicectl device install app --device <identifier> build/Build/Products/Release-iphoneos/AgoraSphere.app
```

- The phone's UDID for `xcodebuild` comes from `xcrun xctrace list devices`.
- When macOS asks whether `codesign` may use a key, choose "Always Allow". Plain "Allow" asks about forty times.
- First launch: Settings > General > VPN & Device Management, and trust your developer certificate.
- `mobile/scripts/device-build.sh` wraps the build, but it has Jordan's team id written into it. Copy it and put in your own.
- **The 7 days.** A free Apple team's signing lasts 7 days. A rebuild reuses the old signing while it is still valid, so it stops on the same day. For a fresh 7 days, move the old profile out of `~/Library/Developer/Xcode/UserData/Provisioning Profiles/` first, then build.

### D. Two lighter ways

- `npm run start:go` opens the project in Expo Go. Calls don't work there (the LiveKit packages are replaced with a stub), but most screens do.
- `npm run web` serves the app in a browser on port 8081. It is the easiest way to be the second person in a test.

### The beta key screen

When it opens, the app asks the site whether the door is shut (`POST /api/beta` with an empty code).

- **Live site** (`EXPO_PUBLIC_SITE_ORIGIN=https://agorasphere.net`): the door is shut. Type the master code exactly as given, or a one-time key from the Discord bot. The app then keeps a pass, which lasts 30 days from the last visit.
- **The site on your Mac** (`http://localhost:3000`, started with `npm run dev` at the repo root): the door is open and no key is asked for, as long as the root `.env.local` has no `BETA_INVITE_CODE`.
- To aim one build at your local site without editing files, put `EXPO_PUBLIC_SITE_ORIGIN=http://localhost:3000` in front of the `xcodebuild` command. The simulator reaches your Mac at `localhost`. A phone needs your Mac's address on the network.
- If a build aimed at your local site shows the key screen, the local site isn't running.
- Metro remembers the site address between bundles. After changing it, also put `EXTRA_PACKAGER_ARGS="--reset-cache"` in front of the build once, or the old address stays in.

### Opening a screen directly

```bash
xcrun simctl openurl booted "agorasphere:///replay/<room id>?sample=trim"
```

The app's link scheme is `agorasphere://`. On a recording, `?sample=trim`, `pending`, `unposted`, `ended` and `factchecks` show made-up states without saving anything or counting a view. They work in development builds, and in a Release build made with `EXPO_PUBLIC_SAMPLES=1`.

### Everything you do is real

There is one database, and no test copy. A development build signed in as you is you.

- A post, comment or message you write is seen by the real accounts (about a dozen people).
- Opening a live room takes a seat in it.
- Opening a recording adds a view (use the sample states above).
- A public room posts a card to the Discord server and notifies followers. For a test room, make it private with an invite code and no spectators.
- Clean up test posts, comments and messages afterwards.

---

## 5. How the code is laid out

### Screens: `mobile/app/` (file names are routes)

| Path | Screen |
|---|---|
| `(tabs)/index.tsx`, `feed.tsx`, `communities.tsx`, `news.tsx` | The four tabs: Home, Feed, Communities, News. The + in the middle of the bar is a button that opens the Create menu, not a screen (`create.tsx` only sends strays Home). |
| `_layout.tsx` | The root: fonts, session, and the providers listed below |
| `beta.tsx`, `sign-in.tsx`, `auth.tsx`, `welcome.tsx`, `agree.tsx`, `forgot-password.tsx` | The way in |
| `room/[id].tsx` | A live room |
| `replay/[id].tsx`, `replays.tsx`, `clips/` | Recordings and clips |
| `c/[id].tsx`, `c/mod/[id].tsx`, `posts/[id].tsx` | A community, its moderation tools, a thread |
| `messages/`, `notifications.tsx`, `friends.tsx`, `people.tsx`, `search.tsx` | People and messages |
| `u/[username].tsx`, `you.tsx`, `edit-profile.tsx`, `settings/` | Profiles and settings |
| `explore.tsx`, `trending.tsx`, `mod.tsx`, `legal/[doc].tsx` | The rest |
| `dev/stage.tsx` | A design screen for the call layout, in development builds only (`agorasphere:///dev/stage`) |

### Everything else: `mobile/src/` (147 files)

| Area | Start with |
|---|---|
| Session, beta pass, sign-in | `session.tsx`, `supabase.ts`, `api.ts` |
| Look and shared parts | `theme.ts`, `ui.tsx`, `pressable.tsx`, `haptics.ts`, `glass.tsx`, `sheetModal.tsx`, `sheetParts.tsx`, `tabBar.tsx` |
| Home and feed | `hero.tsx`, `home.ts`, `feed.ts`, `discover.ts`, `roomCard.tsx`, `replayCard.tsx`, `postCard.tsx` |
| Posts and communities | `communities.ts`, `composer.tsx`, `richText.tsx`, `postActions.tsx`, `embeds.tsx`, `report.tsx` |
| The call | `callSession.tsx` (the call lives at the root so it survives leaving the room screen), `callHost.native.tsx`, `liveRoom.native.tsx`, `roomCall.ts`, `roomBody.tsx`, `roomTiles.tsx`, `roomControls.tsx`, `hostControls.tsx`, `callSettings.tsx`, `miniPlayer.tsx`, `seats.ts`, `roomData.ts` |
| The 3D stage | `amphitheater.tsx` and `amphitheaterScene.tsx` (the website's own scene, shown through an Expo DOM component) |
| Recordings | `replayDock.tsx` (the one shared video player and the mini player), `replayControls.tsx`, `replay.ts`, `recordingPost.tsx`, `clipEditor.tsx`, `broadcast.tsx` |
| Messages and notifications | `messages.ts`, `chatThread.tsx`, `notifications.ts`, `notificationPopups.tsx` |

Files that come in pairs, such as `liveRoom.native.tsx` and `liveRoom.tsx`, are the real phone version and a stand-in for the web build and Expo Go.

The root layout wraps the app in, from the outside in: `SessionProvider`, `CallProvider`, `CreateProvider`, `PostActionsProvider`, `ReplayDockProvider`.

### Code shared with the website

The app imports these website files directly, by relative path. A change to one changes the website too.

- `src/lib/`: `recordingVisibility`, `recordingTrim`, `recordingExpiry`, `recordingStart`, `stageQuality`, `factCheck/*`
- `src/components/agora/`: `AgoraScene3D` (the 3D stage), `callGrid`, `gallerySlots`, `roomPresence`, `hlsTimeline`, `places`, `aboutYou`, `legal`

`mobile/metro.config.js` is what makes this work. It watches those website folders, sends a website file's `@/…` import to the website's `src`, and makes website files use the app's copy of React. Read its header comment before touching it.

Jordan's standing preference: when the site already has something, reuse the site's code in the app instead of drawing it again.

### What the app talks to

- **Supabase, directly**, for almost all reading and writing: tables, database functions and live updates, under the same row rules as the website. Changes to the database are files in `supabase/migrations/` (146 so far).
- **The website's API**, through `apiFetch` in `src/api.ts`, which sends the sign-in token and the beta pass. The routes it uses include `/api/beta`, `/api/beta/pass`, `/api/livekit` (the call token), `/api/egress` (the recorder), `/api/rooms/leave`, `/api/host-mute`, `/api/news`, `/api/news/motions`, `/api/me/data`, `/api/auth/2fa/*`, `/api/auth/reauth`, `/api/auth/forgot-password`, `/api/notify/password-changed`.
- **LiveKit** for calls.
- **Recordings** are video files in Cloudflare storage, played with expo-video.

Sign-in with Google and Discord goes through Supabase and comes back to the app at `agorasphere://auth`, which is on Supabase's allowed list.

### Other documents in the repo

- `mobile/FEATURE-PARITY.md`: the app against the website, feature by feature, and where each gap lives in the code.
- `mobile/AGENTS.md` and the root `AGENTS.md`: Expo 57 and this version of Next.js differ from older ones. Read the versioned docs before relying on memory.
- `docs/ACTIVATION.md`: which server settings switch on which website features.
- Root `HANDOFF.md`: website notes from 31 August. Useful background, partly out of date.

---

## 6. The rules Jordan has set

These came from Jordan's reviews on the phone. New work is expected to follow them.

**Words**

- A community is a "community", never a "board". A thread is a post with its comments.
- People are `@name`, never `u/name`.
- Never the word "debate" in anything a person reads. Say discussion, conversation, room, "take the stage". The database tables keep their old names (`debate_rooms`, `debate_participants`).
- Plain labels. "About this room", not "the frame".

**Look**

- Solid fills: black or off-white. No see-through washes and no colour-tinted buttons on new controls. An "off" state is the solid `colors.off`.
- Liquid Glass only on the floating layer (the tab bar, the floating back button, the player's round buttons), through `src/glass.tsx`. Yellow and content stay solid.
- Never fade glass or anything that contains it. Use the `present` prop on `Glass`.
- Phones get small type and two columns where the site has them. Don't make things bigger by default.
- Banners and page heads touch both edges and the top of the screen, with a floating back button and a title bar that appears on scroll.
- Small grey text must reach 4.5:1 on black. The floor is `#7f7f89`.

**Feel**

- Every press goes through `Pressable` from `src/pressable.tsx`, which gives the haptic tap. There is a Haptics switch in Settings.
- Animate with Reanimated. React Native's own `Animated`, `LayoutAnimation` and `KeyboardAvoidingView` draw at 60 frames a second on a 120 Hz phone. `KeyboardLift` in `src/sheetModal.tsx` replaces `KeyboardAvoidingView`.
- Pop-ups from the bottom use `SheetModal` and the parts in `src/sheetParts.tsx`.
- There is one video player for recordings, owned by `ReplayDockProvider`. Don't create a second.

---

## 7. Checks, branches and deploys

**Before you commit**

```bash
cd mobile && npm run typecheck
```

If you touched anything under the root `src/`, also run from the repo root:

```bash
npx tsc --noEmit && npm test
```

The app has no automated tests of its own (the website's test run skips `mobile/`). Shared logic in `src/lib` is tested there. Everything else has been checked by hand on the simulator.

**Branches**

- `main` is the live website. **A push to `main` deploys agorasphere.net.** App-only changes on `main` deploy nothing, but shared files do.
- Jordan works on `jordan/dev`. Today it is one commit ahead of `main` (`6f0b554`, app only).
- Suggested: your own branch off `jordan/dev`, and agree with Jordan how it gets merged. Don't push to `main` without Jordan.

**Never commit**

- `.env*.local`, signing files, or anything under `mobile/ios` (all git-ignored already).
- A changed `src/components/agora/legal.ts`. The terms and privacy text is a draft and on hold. The copy in the repo is the one without the company's details. Leave it as it is and ask Jordan or Alan.

**Database changes**

A migration changes the live database, because there is only one. Agree each one with Jordan before it is applied, and try it first inside a transaction that is rolled back.

---

## 8. Where it stands

### Phones that have it

- Jordan's iPhone runs `6f0b554`. That copy stops opening on Tuesday 15 December 2026, about 9 PM Pacific.
- Alan builds his own copy from a guide Jordan gave him.
- Until there is TestFlight, somebody has to rebuild each phone's copy every 7 days. Jordan's copy also carries a few diagnostic lines in four files that are not in the repo. Nothing depends on them.

### Built but never checked in real use

These were written and type-checked, and where possible checked with made-up data on the simulator. They have not been seen working with real accounts:

- Posting, trimming or hiding a recording as a real signed-in host, and the "Post the recording?" question after a real room ends.
- Leave on the mini bar during a call, including the host's "Close the stage?" question.
- The recorder check for rooms hosted from the phone.
- The Simple stage switch inside a room.
- Friends' "In a room / In queue" status and the Join button.
- "Load more" on Your feed while signed in.
- Host controls, invites, the watch-only mode for very large rooms, and other people's shared screens.
- Reporting a post or comment from the app.

A two-person pass over calls on real phones is the most valuable testing you could do first.

### Open gaps

| Gap | What it needs |
|---|---|
| Phone alerts (push) | The paid Apple account, plus sending from the server. In-app pop-ups already exist (`notificationPopups.tsx`). |
| Sign in with Apple | The paid Apple account. Apple's review usually requires it because the app offers Google sign-in. |
| agorasphere.net links opening the app | The paid Apple account. |
| Sharing your screen from the phone | Native iOS work (ReplayKit), probably the paid account too. |
| Android | Never built. The tab bar's icons are Apple's symbols only, so Android has none yet. |
| TestFlight and the App Store | Section 9. |

`mobile/FEATURE-PARITY.md` has the full list. Its ranked top 12 was written on 7 December, before two rounds of fixes: items 2 to 5 and 7 to 12 are now done, item 1 is half done (pop-ups in the app yes, phone alerts no), and item 6 (screen share) is open. The tables further down that file are more current than the ranked list.

### Work that exists but is not in `jordan/dev`

Two branches sit on Jordan's Mac only. They have not been pushed, merged or reviewed, and both touch app files, so they may collide with each other and with your work. Ask Jordan to decide on them before you start anything nearby.

- `claude/suspicious-carson-bfcc85` (`e123b9c`, 17 files): a share sheet, shared cards in messages, and full post editing in the app.
- `claude/cranky-jackson-a3d620` (`4a2769b`, 29 files): stops a recording's address being read straight from the table. It includes two database migrations that have not been applied.

### Ideas Jordan has raised, not decided

- The first screen should have something moving: the top card on Home and the card you stop on in Your feed playing silently.
- Reels: short vertical moments cut from discussions, and where they would sit in a five-slot tab bar.

---

## 9. Getting it to other people

As far as I know, only the D-U-N-S request has been started. Check with Jordan.

- **The paid Apple Developer account.** The company can enrol as an organization. Apple asks for a D-U-N-S number, an email address at the company's own domain, and a public website on that domain. agorasphere.net currently shows strangers only the key screen, so a public page is needed first.
- **The real bundle id.** `net.agorasphere.app` is in `app.json` and must be registered by the paid team, not by anyone's free account.
- **Not set up:** EAS (there is no `eas.json`), TestFlight, App Store listing, push certificates.
- A free Apple team cannot sign push notifications, Sign in with Apple or associated domains, which is why those three gaps wait on the account.

---

## 10. Traps that have already cost time

**Mixed Debug and Release frameworks.** Every prebuilt framework in `ios/Pods` must be the same kind as the build you are making. A mix shows as link errors naming `Sealable` or `ShadowNode::getDebugName`, or a crash at launch in `Props::Props`. From `mobile/ios/Pods`, with `<Kind>` as `Debug` or `Release`:

```bash
NODE_BINARY=node node ../../node_modules/react-native/scripts/replace-rncore-version.js -c <Kind> -r 0.86.3 -p "$PWD"
```

```bash
node ../../node_modules/react-native/third-party-podspecs/replace_dependencies_version.js -c <Kind> -r 0.86.3 -p "$PWD"
```

Each script skips its work if a marker file says the kind is already right, and with no marker it assumes Debug. `pod install` can leave the marker missing or wrong. If a script says there is nothing to replace, write the other kind into `React-Core-prebuilt/.last_build_configuration` or `ReactNativeDependencies/.last_build_configuration` and run it again. An Expo prebuilt pod can be wrong too (ExpoModulesCore, ExpoModulesWorklets, ExpoFont, ExpoFileSystem, ExpoImage, ExpoImageManipulator, ExpoVideo). For one of those, delete its `artifacts/.last_build_configuration` and run, with the kind in lower case:

```bash
node ../../node_modules/expo-modules-autolinking/scripts/ios/replace-xcframework.js -c <kind> -m <Pod> -x "$PWD/<Pod>"
```

**Native project**

- `expo prebuild` wipes `mobile/ios` even without `--clean`. Run `pod install` after it, every time.
- Adding a native package means: `npx expo install <package>`, prebuild, `pod install`, then rebuild the simulator app and every phone copy. A phone that only got new JavaScript will crash on the missing native part.
- `npx expo install` cannot write a plugin into `app.config.js`. Add the plugin to `app.json` by hand, or prebuild leaves it out.
- "Failed to register bundle identifier": the id is taken by another team. Use your own (section 3, step 4).
- Code signing fails with `errSecInternalComponent`: the keychain question could not be shown from that shell. Run the same command in your own Terminal window.

**App code**

- iOS will not show a second pop-up while one is still on screen. Anything that opens after a sheet closes must run from `SheetModal`'s `onGone`.
- The Supabase client uses the implicit sign-in flow on purpose. LiveKit's set-up leaves a partial `crypto` object, and the PKCE flow throws with it.
- `@livekit/react-native` must stay on version 3. Version 2.12 broke the native build. `package.json` has an `overrides` entry that keeps the Expo plugin on the same version.
- The 3D stage is the first thing to suspect when a room is slow or the phone gets warm. Call Settings has a Simple stage switch.
- The home screen may show a live room. Tapping it in a test build joins it for real.

---

## 11. A suggested first week

1. Go through section 2 with Jordan.
2. Build path A, enter the beta code, sign in, and look at every tab.
3. Get path B working so you have fast refresh.
4. Put a copy on your own phone (path C).
5. Read `mobile/FEATURE-PARITY.md`.
6. With Jordan and one other phone, run a real call end to end and work through "Built but never checked in real use".
7. Ask Jordan to decide on the two unmerged branches, then choose the first piece of work from section 8.
