# Website vs phone app: what's missing

Checked on 7 December 2026 against `jordan/dev` at `9f22ae9`, by reading the code of both, not by using them. "Yes" means the app does the same thing. "Partly" means it does some of it, and the last column says what's left. "No" means it's missing. Things that only make sense with a mouse and keys (shortcuts, hover previews, theater mode) aren't counted as gaps.

The short version: the app is close. Communities, moderation, messages, search, settings, sign-in, notifications in the app and the replay player all match the site almost exactly. The gaps fall into three groups. The phone stays silent when something happens. Lists end after 30 items. And several smaller live-room and replay pieces are thinner than on the site.

---

## Brought over on 14 December

Between 10 and 14 December the site gained about thirty changes and the app none. This is what was brought across, in the worktree, on 14 December. The tables further down were written on 7 December; where a row below disagrees with them, this section is the newer one.

"Seen" means looked at on the simulator. Nothing here was tried in a live call: that needs two signed-in people.

| What the site gained | In the app now | Seen? What's left |
|---|---|---|
| Room chat keeps up past 100 lines | Reads the newest hundred, adds lines as they arrive, reads again when the connection comes back | Seen with a real 50-line chat (read only). No room has more than 100 lines to try it on |
| The recorder is asked again when a start fails | Same schedule as the site's | Not tried (needs a live room) |
| A big room's broadcast is not a recording | The host's phone still starts the recording when the room's stream is only the broadcast | Not tried |
| Emoji: tray stays open, hold to repeat, sent in batches | Yes | Seen with made-up emoji; not over a real call |
| "About this room" at the top of Chat | A card with Hide, and a switch to bring it back | Seen |
| Voice rings from each speaker's own word | The app reads them; it doesn't send its own yet | Not tried |
| Microphone keeps sending while quiet | Yes, from the next call joined | Not heard on a phone |
| "Original mic sound" switch | **No** | iPhones ignore the request as the call library stands; needs native work and a new build |
| Host deletes a recording | Delete beside Edit, "Delete it" after a live, "Delete recording" in the details; each asks first | Seen in the made-up states. A real delete was not tried |
| Host chooses "Show the audience" for a recording | The switch is in the details | Seen. The app doesn't draw that view itself; it's watched on a computer |
| Updates page and "What's new" | An Updates page, and the last slide on Home | Seen |
| A clip as a vertical video | "Vertical video" on the clip page, then "Download vertical video" (opens in the browser) | Seen in each state with made-up answers. The site hasn't finished one yet either |
| News: questions on each story, rooms about it | Yes, using the site's own matching | Seen with made-up questions: no story has drafted questions today, on the site either |
| The amphitheater's new look, the line along the path to the mic | Arrives by itself: the app runs the site's own stage | Seen |
| Roundtable rooms | Nothing to bring | Switched off on the site |
| Coming up on stage in about a second, without rejoining | The app asks the site to match the call to the seat, asks again a moment later, and rejoins once only if that fails. A press on the mic in that moment waits instead of failing. Someone sent back stops sending at once | **Not tried.** Before this, someone brought up from the app, or by a host on the app, could not speak until they left and came back |
| Nobody can put themselves on stage; accepting an invite is one checked step | Accepting goes through the same step. If the invite is no longer good the card says "That invite is no longer open." with OK | Seen (the card). Not tried against a real invite |
| Invites lapse after two minutes | Yes: a lapsed one isn't shown on entering, and an open card turns into the "no longer open" note | Seen (the card) |
| One way up per room: the line, or a panel | The Room tab has "How people come up to speak" (The line / Panel), and each shows only its own controls, as on the site | Seen with made-up people. Switching a real room was not tried |
| A panel speaker can step down by themselves | Yes. In the app it has its own icon and asks first (the site's button has its word under it; the app's row is icons only) | Seen |
| Co-hosts: lock requests; can't move another co-host or the owner | Yes, through the site's checked steps; what's refused is hidden or said in words | Not tried |
| A big room's broadcast starts by itself | The app's "HLS broadcast" Start/Stop button is gone (in a recorded room its Stop ended the recording). The owner sees "Big room: new listeners join the broadcast, about 10 seconds behind." while it's on | Seen (button gone). The line itself needs a big room |

Things to know before these reach a phone:

- **A phone build is needed.** None of this is on Jordan's or Alan's phone.
- **The call changes are the risky part.** How the app's call follows a seat was rewritten from reading the code, with no live call to try it in. It should be tried with two accounts (one on the site, one on the app; then both on the app) before anyone relies on it: bring someone up, send them back, accept an invite, switch between the line and a panel.
- **The recording-address seal** (branch `claude/cranky-jackson-a3d620`) will have one more place to change when it lands: `fetchNewsTies` in `mobile/src/home.ts` reads `recording_url`, as the site's News page does.

---

## The gaps that matter most, ranked by how soon a beta user would notice

1. **Nothing reaches you on the phone.** When someone you follow goes live, a reminder fires, someone replies to you or a friend messages you, the app says nothing. It doesn't buzz the phone, and if you're in the app it shows no pop-up either. Only the number on the bell changes. The site shows a pop-up while you're looking and a Chrome alert when you're not. Pop-ups in the app need no Apple account. Alerts on a locked phone need the paid Apple Developer account and a way for the server to send them.
2. **Lists stop at 30.** Your feed ends after 30 items with no "Load more". The same goes for a community's posts and the Comments tab on a profile. The site lets you keep going on all three. Anyone who scrolls for a minute hits the end.
3. **The "For TikTok" button on a clip always fails.** It asks the website for a part that was removed on 16 November, when clips became windows of the recording, and then shows "Couldn't make the file — try again." The site has no such button any more.
4. **Leaving from the small bar at the bottom.** If you go back from a live room, a bar stays at the bottom with Leave on it. That Leave only ends the call. It doesn't give up your seat the way leaving inside the room does. If you're the host, it doesn't ask "Close the stage?", so the room can stay open with nobody hosting. The bar also has no picture and doesn't show who is speaking. The site's small window shows the live stage, "X is speaking" and when the room has ended.
5. **Rooms hosted from the phone can lose part of their recording.** While the host is on the site, their page checks the recorder every 20 seconds and starts a new part if LiveKit dropped it (the September "replays cut short" fix). The app never does this check, so a room hosted from a phone can end up with a replay that stops partway.
6. **You can't share your screen from the phone.** Speakers on the phone can see someone else's shared screen but have no Share button of their own. iPhones need extra native work for this, so it's a bigger job.
7. **No way to turn off the 3D stage.** The site's call settings have a Simple stage switch for slow computers. The app always draws the 3D amphitheatre, which is the first thing to suspect when a room feels slow or the phone gets warm.
8. **Past discussions are harder to find and don't play in threads.** The site has a Replays page (field chips, newest first, the full archive). The app has no Replays screen, only Explore and Trending. On the site, a room's discussion thread plays the recording at the top, and a clip shared in a post plays inside the post. In the app both are just a link.
9. **Trending is a different list.** The site ranks the 30 hottest rooms: live rooms by how many are watching, replays by views, fading with age. The app shows 12 rooms sorted only by whether they're live, scheduled or over. It also lacks three topic chips (Sports, Foreign Policy, Politics (Ethics)). Someone who uses both sees two different "Trending" lists.
10. **Your friends list doesn't say what friends are doing.** The site splits friends into Online and Offline and says "In a room", "In queue" or "Online", with a "Join their room" button. The app shows a coloured dot and nothing else.
11. **Some posts look wrong in the app.** Tables, code blocks, headings, superscript and numbered lists written on the site don't show properly in the app. The app's editor can't write them either: it has bold, italic, strikethrough, code, quote, lists, link and spoiler, but no heading, table, code block or superscript.
12. **Profiles are missing small things.** Social links are saved but never shown on a profile in the app. The Message button for friends is only in the ⋯ menu, not in the header. Your own profile has no "New post" button.

Below those, roughly in order: password reset opens the website. Replay comments can't always be opened as a full thread. The clip page's seek bar covers the whole recording instead of the clip, and clips can't be downloaded. The replay seek bar has no time preview, and there's no full speed menu or volume slider. The feed forgets which tab you were on. "About this room" is plain text in the app. "Today's Motion" is missing on News. A host can't copy the restream link for OBS.

### Before beta users can get the app at all

These aren't site features, but no beta user sees the app until they're done:

- **The paid Apple Developer account** (you were told on 9 October to enrol as an individual). Until then the app can only be put on a phone by hand from this Mac, and that copy stops opening after 7 days. TestFlight, phone alerts and "Sign in with Apple" all need the paid account.
- **Sign in with Apple.** Neither the site nor the app has it. Apple's review usually requires it when an app offers Google sign-in, as this one does.
- **agorasphere.net links don't open the app.** A link someone sends you opens the website, even with the app installed. That needs the paid account too.
- **No Android build yet.**

---

## Sign-in and account

| Feature | Site | App | Gap |
|---|---|---|---|
| Email and password sign-in, sign-up with a username, resend the verification email | Yes | Yes | — |
| Google sign-in | Yes | Yes | — |
| Discord sign-in | Yes | Yes | — |
| Sign in with Apple | No | No | Needed for the App Store (see above) |
| Two-step code at sign-in, with resend | Yes | Yes | — |
| Forgot password (send the email) | Yes | Yes | — |
| Choosing a new password from the email | Yes | No | The email link opens the website in a browser |
| Browse as a guest | Yes | Yes | — |
| Beta key door | Yes | Yes | The app also notices when your pass runs out and keeps it alive |
| Discord door (Discord server members get in without a key) | Built (last noted as still waiting on its secret on Vercel) | No | The app's beta screen only links to the Discord invite |
| Welcome steps (profile, then people to follow) | Yes | Yes | — |
| Terms agreement step (birth date, country, US state) | Built, not in force yet | Built, not in force yet | Both use the same text; nothing to do until the terms go live |
| Terms and privacy pages | Yes | Yes | — |

## Home, feed and finding things

| Feature | Site | App | Gap |
|---|---|---|---|
| Hero carousel (live rooms and news, Queue a discussion) | Yes | Yes | — |
| News ticker under the hero | Yes | No | Taken out of the app on purpose (7 December) |
| Team note (featured posts) | Yes | Yes | — |
| Topic chips, Popular rooms, Scheduled with reminder bell, Daily topics queue | Yes | Yes | The site's "Explore all" opens Explore with that topic picked; the app's opens it unfiltered |
| Home updates by itself | Rooms, seats, people and posts | Rooms only | People and posts on Home don't refresh until you pull down |
| Feed tabs: All, Following, My communities, Popular | Yes | Yes | The site remembers your tab; the app goes back to All |
| Feed: Live now strip, "why you're seeing this", posts, reposts, comments, scheduled rooms, replays | Yes | Yes | — |
| Feed: Load more | Yes | **No** | Stops after 30 items |
| Feed: tapping a comment jumps to it in the thread | Yes | Partly | Opens the thread at the top |
| People to follow | Yes, follow and unfollow | Partly | Follow only, and shown on different terms |
| Side column on wide screens (Live now, Who to follow, Queue, Upcoming) | Yes | No | Desktop layout; not needed on a phone |
| Explore (search, field, status and language filters) | Yes | Yes | Only reachable from Home's "Popular rooms" |
| Trending | 30 rooms, ranked by viewers and views | **Partly** | 12 rooms sorted only by status; three topic chips missing (see the ranked list) |
| News: major stories, more headlines, Read at, Start a discussion, Queue a conversation | Yes | Yes | — |
| News: the questions drafted from each story, how many are in line, rooms already on it | Yes | Yes | Added 14 December. The for/against split the site shows on hover isn't shown |
| News: Today's Motion (Agree / Disagree, rooms on it) | Yes | No | — |
| News: suggested motions | Yes | No | — |
| Create menu (Create a Discussion, Write a post, New community) | Yes | Yes | — |
| Replays page (every past discussion, field chips) | Yes | **No** | No screen for it |

## Posts and comments

| Feature | Site | App | Gap |
|---|---|---|---|
| Write a post (title and text) to a community or your own profile | Yes | Yes | — |
| Pictures in posts | Yes | Yes | The app picks from Photos only, not the camera |
| GIFs | Yes | Yes | — |
| Community tag on a post | Yes | Yes | — |
| Attach a Queue conversation (verified people) | Yes | Yes | — |
| Bold, italic, strikethrough, links, @mentions, spoilers | Yes | Yes | — |
| Headings, tables, code blocks, superscript, numbered lists | Yes | **No** | Shown wrong in the app and can't be written there |
| Formatting shown as you type | Yes | No | The app inserts symbols instead |
| @mention suggestions while typing | Yes | Yes | — |
| Emoji picker | Yes | Yes | — |
| Edit a post | Yes | Yes | Plain text box in the app |
| Delete your post; moderators remove others' | Yes | Yes | — |
| Pin a post (community moderators) | Yes | Yes | — |
| Feature on home (site moderators) | Yes | Yes | — |
| Repost with your take | Yes | Yes | — |
| Share, copy link, copy text | Yes | Yes | The app uses the phone's share menu |
| Up and down votes on posts and comments | Yes | Yes | — |
| Clip shared in a post | Plays inside the post | Partly | A link to the clip page only |
| Room's discussion thread plays the recording | Yes | **No** | — |
| Comments: nested replies, collapse, Top/New, pinned first, pin, delete, copy, link | Yes | Yes | — |
| Pictures and GIFs in comments | Yes | Yes | The app lets a comment be only a picture; its limit is 4,000 characters (site 10,000) |
| Picture viewer | Yes, with "Open original" | Partly | No open original or save; the app has pinch to zoom |

## Communities and moderation

| Feature | Site | App | Gap |
|---|---|---|---|
| Your communities, Discover, search, bookmarked first | Yes | Yes | — |
| All communities' posts, Best / New / Top | Yes | **Partly** | Stops after 30 posts; the site has "Load more" |
| Community page: banner, picture, about, rules, bookmarks, moderators, live and scheduled discussions | Yes | Yes | — |
| Start a discussion in a community (moderators) | Yes | Yes | — |
| Join, leave | Yes | Yes | The app asks before you leave |
| Private communities: apply with the question, pending, approve or deny | Yes | Yes | — |
| Invite friends to a community | Yes | Yes | — |
| Mute, block, copy link | Yes | Yes | The site also has a mute bell on the About card |
| New community (and who's allowed to make one) | Yes | Yes | Same rules on both |
| Change banner, picture, about, rules, bookmarks, the application question, private | Yes | Yes | — |
| Post tags | Yes | Yes | — |
| Make or remove moderators | Yes | Yes | — |
| Members list, bans with a reason, unban, moderator log | Yes | Yes | — |
| Site moderators: report queue | Yes | Yes | Settings → Moderation |
| Site moderators: warn, suspend, ban, verify a person | Yes | Yes | — |
| Report a person (profile, room, chat, messages) | Yes | Yes | — |
| Report a post or a comment | Yes | Yes | Post and comment menus; the queue links to it and can remove it. Needs migration 20261208 |
| Staff totals desk (/totals) | Yes | No | Staff-only; fine to leave on the site |
| Verified marks beside names | Yes | Yes | — |
| Blocked-word filter | Yes | Yes | Same word list |

## Live rooms

| Feature | Site | App | Gap |
|---|---|---|---|
| Create a room: question, field, language, picture | Yes | Yes | The app crops the picture to 16:9; the site saves a square without cropping (a 16:9 crop for the site is on a separate branch, not merged) |
| Schedule for later | Yes | Yes | — |
| Private room, who can enter, spectators, invite code, join by code | Yes | Yes | — |
| Room hosted by a community | Yes | Yes | — |
| Reminder bells on scheduled rooms | Yes | Yes | The app also has them on community pages |
| Entering (the sky, "room is gone", try again) | Yes | Yes | — |
| 3D amphitheatre, audience / speaker view | Yes | Yes | The app runs the site's own 3D stage |
| Simple stage (no 3D) | Yes | **No** | Always 3D in the app |
| Camera layouts: gallery, several speakers, pin someone | Yes | Yes | — |
| Small faces for people without a camera | Yes | No | Everyone gets a full tile in the app |
| One-on-one match from the queue | Amphitheatre behind the two | Partly | The app shows only the two pictures |
| Raise hand, the line for the mic or a panel, step down | Yes | Yes | The line / panel choice added 14 December |
| Matchmaking queue with a side and an opponent | Yes | Yes | — |
| Mic and camera on and off, switch camera | Yes | Yes | The app also flips front and back |
| Choose the microphone, "Test speaker" sound | Yes | Partly | The app picks speaker or earpiece and AirPods instead |
| Volume, mic level meter | Yes | Yes | — |
| Share your screen | Yes | **No** | Watching someone else's share works |
| Host controls: requests, audience, stage, invite up, make speaker, co-host, mute, mute all, send to audience, remove, lock, end | Yes | Yes | — |
| Host: change the room picture mid-room | Yes | Yes | — |
| Broadcast for big audiences | Starts by itself | Starts by itself | Since 14 December neither has a button; the owner sees a line while it's on |
| Host: recording check every 20 seconds | Yes | **No** | See the ranked list, item 5 |
| "About this room" | Rich text, can stay on screen | Partly | Plain text. Since 14 December it sits at the top of Chat as a card that can be hidden |
| Room chat (rules first, live) | Yes | Yes | Links can be tapped in the app, not on the site |
| Emoji reactions | Yes | Yes | Since 14 December the tray stays open and a held emoji repeats, as on the site |
| "N in audience" | Yes | Yes | — |
| Invite to the stage (they say yes or no) | Yes | Yes | — |
| Invite a friend into the room | From anyone's menu | Partly | Only from people on stage or in the strip, not from chat names |
| Restream link for OBS / Streamlabs | Yes | No | Host-only |
| Keep watching while you browse | Live picture, who's speaking, ended state | **Partly** | Text bar only; its Leave doesn't free your seat or ask the host to close (ranked item 4) |
| Leaving from the room (host asked to close the stage) | Yes | Yes | — |
| Ended card, private door, room gone → replay | Yes | Yes | — |
| Report the stream or someone in it | Yes | Yes | — |

## Replays and clips

| Feature | Site | App | Gap |
|---|---|---|---|
| Replay cards: picture, length, host, "N views · X ago" | Yes | Yes | — |
| Replays page | Yes | **No** | See the ranked list |
| Watch page layout | Video, buttons under it, side column | Partly | One column on a phone, which is fine; plain "Loading…" instead of the outline |
| Opens where people first speak; expiry and deleted notes | Yes | Yes | The expiry explanation isn't shown on screen in the app |
| Play, pause, 10 seconds back or forward | Yes | Yes | The app also has double-tap to skip |
| Seek bar | Time preview, buffered part, labelled fact-check marks | Partly | Scrubbing with a live picture, but no time preview, buffered part or labels |
| Speed | Menu, remembered | Partly | Tap to cycle; remembered |
| Volume | Mute and slider | Partly | Mute only |
| Full screen, picture in picture, AirPlay | Yes | Yes | The app also turns the phone sideways |
| Cast to a TV (Chrome cast) | Yes | No | AirPlay works |
| Keep watching while you browse | Browser picture in picture only | **App is ahead** | The app's mini player: drag to a corner, pull down to shrink, plays on with the screen off |
| Transcript: follows along, tap to jump, search, names | Yes | Yes | A section to open instead of a side panel |
| Fact checks: card over the video, marks, list, under transcript lines | Yes | Yes | — |
| Like, views, share | Yes | Yes | — |
| Comments under a replay | Yes, with "Open full thread" | Partly | No "Open full thread" unless the room was posted to a community, so replies and votes on those comments can't be reached |
| More past discussions | Yes | Yes | — |
| After a live, the host is asked "Post the recording?" (Post it, Keep it private, Decide later) | Yes | Yes | Added 8 December. The app asks from a sheet when the host ends the room, and again from a "Post it" line on the recording's own page |
| Before posting: trim the ends, title, description | Yes | Yes | Added 8 December. Drag the two ends, or "Start here" / "End here" while it plays |
| A recording that's private or not posted yet is hidden from everyone but its host | Yes | Yes | Added 8 December: out of Replays, Explore, Trending, profiles, threads, clips and "More past discussions". The host sees it marked "Private" or "Not posted" |
| A trimmed recording plays only the part the host kept | Yes | Yes | Added 8 December: the clock, seek bar, skips, transcript, fact checks, mini player and new clips all keep to it |
| Host changes a posted recording (trim, title, description, make it private) | Yes | Yes | Added 8 December: "Edit" on the recording's page |
| Description under a recording | Yes | Yes | Added 8 December |
| Make a clip | Drag the ends on a strip, loops while you choose | Partly | Ends move 5 seconds at a time or "Here" |
| Clip page | Plays just the clip, Download, Post to community, More clips | Partly | The seek bar covers the whole recording; no Download |
| Download a clip as a video | Yes | No | — |
| A clip as a vertical video | Yes (since 14 December) | Yes | Added 14 December: "Vertical video", then "Download vertical video", which opens it in the browser to save. The old "For TikTok" button was removed on 7 December |
| List of clips (Most watched / Yours) | No | App only | — |
| Clips from this discussion, on the replay | No | App only | Can miss this room's less-watched clips: it only looks among the 24 most-watched clips overall |

## Messages

| Feature | Site | App | Gap |
|---|---|---|---|
| Inbox with friends and groups, unread counts, search | Yes | Yes | The site counts unread messages, the app unread chats |
| Start a chat or a group | Yes | Yes | — |
| Text, pictures, GIFs, emoji | Yes | Yes | The app puts emoji at the end, not where you're typing; Photos only, no camera |
| Reactions on messages | Yes (one-to-one) | Yes | — |
| Reply with a quote | Tap the quote to jump to the original | Partly | The quote can't be tapped |
| Copy, unsend for everyone, delete for you | Yes | Yes | — |
| Seen, typing | Yes | Yes | — |
| Links in messages | Plain text | **App is ahead** | Tappable, and AgoraSphere links open in the app |
| Community invites in a chat | Yes | Yes | — |
| Chat menu: profile, add friend, new group, delete chat, block, report | Yes | Yes | — |
| Group info: rename, add, remove, leave | Yes | Yes | — |
| Messages panel on every page | Yes | No | The app uses a full inbox screen; fine on a phone |

## Notifications

| Feature | Site | App | Gap |
|---|---|---|---|
| Notifications page: filters, by day, mark all read, live | Yes | Yes | — |
| All 19 kinds with the same wording | Yes | Yes | — |
| Accept or dismiss friend requests | Bell panel only | Yes | The app also has them on the full page |
| Pop-up when one arrives while you're using it | Yes | **No** | Only the bell count changes |
| Alert when you're not looking | Chrome alerts | **No** | No phone alerts at all (needs the paid Apple account) |
| Emails (batched, Saturday digest, replay ready, reminders) | Yes | Settings only | The emails themselves are sent the same for everyone |
| Room reminders | Bell, email and Chrome alert | Partly | Bell and email; no phone alert |

## Search

| Feature | Site | App | Gap |
|---|---|---|---|
| Recent searches, suggestions, topic chips, Trending now | Yes | Yes | — |
| Results: All, Discussions, Posts, Comments, Communities, People, Load more | Yes | Yes | — |
| Vote, join or follow from the results | Yes | Yes | — |

## Profiles, follows and friends

| Feature | Site | App | Gap |
|---|---|---|---|
| Banner, picture, name, verified mark, LIVE, @username, joined, bio | Yes | Yes | — |
| Social links on the profile | Yes | **No** | Saved in Edit profile but never shown |
| Followers, following, Goatedness, Friends, "Also followed by" | Yes | Yes | — |
| Tabs: Discussions, Scheduled, Posts, Reposts, Comments, Communities | Yes | Partly | Comments stops at 30 |
| New post from your own profile | Yes | No | — |
| Message button in the header (friends) | Yes | Partly | Only in the ⋯ menu |
| Follow, add friend, add back | Yes | Yes | — |
| Share profile | Copies the link | Yes | The app uses the phone's share menu |
| Edit profile: picture, banner, name, @username, bio, links | Yes | Yes | Cropping uses the phone's own square / wide crop instead of the site's |
| Follower and following lists with search | Yes | Yes | — |
| Person menu: message, follow, favourite, copy link, block, report, moderator actions | Yes | Yes | — |
| Picture placeholder | A colour per person | Partly | Plain grey letter |
| Friends list, favourites first, "Follows you", add by username | Yes | Yes | — |
| What friends are doing (Online / In a room / In queue, Join their room) | Yes | **No** | A coloured dot only (ranked item 10) |
| "N online" friends card | Yes | No | Friends is in the You menu |
| People to follow | Yes | Yes | — |

## Settings

The app has the same 11 sections as the site's Settings page, with the same switches.

| Feature | Site | App | Gap |
|---|---|---|---|
| Account: email, password, sign out everywhere, two-step sign-in | Yes | Yes | — |
| Room defaults (join muted, camera off) | Yes | Yes | — |
| Recordings switch and storage | Yes | Yes | — |
| Notifications: what shows in the app, what's emailed, Saturday digest | Yes | Yes | The phone-alerts card is only text, since there are none yet |
| Appearance: reduce motion | Yes | Yes | The app also has a Haptics switch |
| Privacy, blocked people, delete account | Yes | Yes | — |
| Data & Coach: choices, download your data, delete what was worked out about you | Yes | Yes | The download comes as text in the share menu, not a file |
| Terms & privacy, About you | Yes | Yes | — |

---

## Missing on both (not a gap between them)

- Reporting a community, replay or clip. People, posts and comments can be reported.
- Captions on replays, and links to a moment in a replay.
- Editing a comment or a message.
- A host deleting a replay or clip. They only expire after 30 days.
- Handing a community to a new owner, or deleting a community.
- The host's "Ban from discussion" and server mute in a person's menu. Both are built, but neither the site nor the app shows them in a live room, so only Remove works.
- Searching clips.
- Polls, saved posts.

## What the app has that the site doesn't

- **A mini player for replays:** drag it to a corner, pull the replay down to shrink it like YouTube, and it plays on with the screen off.
- **Double-tap to skip, scrubbing with a live picture, full screen that turns the phone.**
- **The 3D stage on phones.** On the site, phones get a flat backdrop.
- **Muting someone's sound or hiding their camera just for you**, from their tile. The site's menu has these but never shows them in a room.
- **A host's quick sheet when tapping a speaker:** mute, co-host, send to the audience.
- **Speaker or earpiece, AirPods and AirPlay**, front and back camera, sound with the screen off.
- **Links you can tap in room chat and messages.** AgoraSphere links open the matching screen in the app.
- **Cropping a room picture to 16:9** when you make a room or change it mid-room.
- **Reminder bells on community pages.**
- **The Clips list** (Most watched / Yours), and "Clips from this discussion" on a replay.
- **"Make this a thread in a community"** for a host on their replay.
- **Pictures in replay comments.**
- **The phone's share menu** for posts, profiles and rooms.
- **Haptics**, with a switch in Settings.
- **Asking before you leave or block a community**, and a proper box for a ban reason. The site acts at once and uses a browser pop-up.
- **Blocked words checked as you type** in community settings, tags and applications. The site checks them only when saving.
- **Pull down to refresh** on most screens, and threads you've read before opening at once.

---

## For whoever picks these up

Where each top gap lives in the app:

| Gap | Where to look |
|---|---|
| Pop-ups and phone alerts | `mobile/src/notifications.ts` (`watchUnread`); the site's pop-ups are `src/components/notifications/NotificationToasts.tsx`; the server sends Chrome alerts from `src/lib/webPush.ts` |
| Lists stop at 30 | `mobile/app/(tabs)/feed.tsx` (calls `fetchFeed` once), `mobile/src/communities.ts` (`FEED_PAGE`), `mobile/src/profile.ts` (comments) |
| "For TikTok" button | `mobile/app/clips/[id].tsx` (`forVertical`, calls `/api/clips/[id]/export`, which no longer exists) |
| Small bar's Leave | `mobile/src/miniPlayer.tsx` and `mobile/src/callSession.tsx` (`leave` only clears the call); compare `vacateSeat` in `mobile/src/seats.ts` and the site's `src/components/agora/MiniCall.tsx` |
| Recording check | the site's `src/components/agora/AgoraRoomPage.tsx` (`check_recording` every 20 s); the app's `/api/egress` calls are in `mobile/src/roomData.ts` |
| Screen share | the site's `src/components/agora/useAgoraCall.ts` (`toggleScreenShare`) |
| Simple stage | the site's `src/components/agora/CallSettings.tsx` and `src/lib/stageQuality`; the app's `mobile/src/amphitheater.tsx` |
| Replays page, replay and clip players in threads | the site's `src/app/(chrome)/replays/page.tsx`, `src/components/community/ReplayEmbed.tsx`, `ClipEmbed.tsx`; the app's `mobile/app/posts/[id].tsx` |
| Trending | `mobile/src/discover.ts` (`fetchTrendingRooms`, 12 rows) vs the site's `src/lib/trending.ts` |
| Friends' status | `mobile/app/friends.tsx` vs the site's `src/components/friends/FriendsSection.tsx` |
| Post formatting | `mobile/src/richText.tsx` and `mobile/src/composer.tsx` vs the site's `src/components/community/RichText.tsx` |
| Profile links, Message, New post | `mobile/src/profileScreen.tsx` vs the site's `src/components/ProfileView.tsx` |
| Clips from this discussion | `mobile/app/replay/[id].tsx` (`fetchClips` with a limit of 24, then filtered by room) |
| Posting, trimming and hiding recordings | `mobile/src/recordingPost.tsx` (the sheet and the after-a-live prompt), `mobile/src/replayDock.tsx` (keeps the player inside the trim), and the shared rules in the site's `src/lib/recordingVisibility.ts` and `src/lib/recordingTrim.ts`; the site's screen is `src/components/agora/RecordingPostScreen.tsx`. To see the states without hosting a room, open `/replay/<id>?sample=pending`, `unposted`, `ended` or `trim` in a development build: they save nothing and add no view |
