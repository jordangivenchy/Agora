import { describe, expect, it } from "vitest";
import {
  aisleLine,
  deriveStageRole,
  handsUp,
  inviteTimeLeft,
  INVITE_OPEN_MS,
  missingFunction,
  outOfSeat,
  runsLine,
  sortRequests,
  stageMode,
  stageRefusalText,
  type StageParticipant,
} from "./stage";

const HOST = "host-1";
const seat = (user_id: string, over: Partial<StageParticipant> = {}): StageParticipant =>
  ({
    id: `row-${user_id}`,
    room_id: "room-1",
    user_id,
    role: "spectator",
    stance: null,
    stage_role: "audience",
    hand_raised_at: null,
    left_at: null,
    user: { username: user_id, avatar_url: null },
    ...over,
  }) as StageParticipant;
const at = (s: number) => new Date(Date.UTC(2026, 11, 13, 20, 0, s)).toISOString();
const ids = (list: StageParticipant[]) => list.map((p) => p.user_id);

describe("missingFunction", () => {
  it("is true when the database doesn't have the function yet", () => {
    expect(
      missingFunction({
        code: "PGRST202",
        message: "Could not find the function public.accept_stage_invite(p_invite) in the schema cache",
      })
    ).toBe(true);
    expect(missingFunction({ message: "Could not find the function public.host_set_stage_role" })).toBe(true);
  });

  it("is false for a refusal, so a refused request never falls back to a direct write", () => {
    expect(missingFunction({ code: "P0001", message: "invite_withdrawn" })).toBe(false);
    expect(missingFunction({ code: "42501", message: "owner_only" })).toBe(false);
    expect(missingFunction({ code: "P0001", message: "room_not_active" })).toBe(false);
  });

  it("is false when nothing went wrong", () => {
    expect(missingFunction(null)).toBe(false);
    expect(missingFunction(undefined)).toBe(false);
  });
});

describe("stageRefusalText", () => {
  it("says an invite is no longer open, whatever closed it", () => {
    for (const code of ["invite_not_found", "invite_not_pending", "invite_withdrawn", "invite_already_answered", "invite_expired"]) {
      expect(stageRefusalText(code)).toBe("That invite is no longer open.");
    }
  });

  it("says who may do it when a host is refused", () => {
    expect(stageRefusalText("owner_only")).toBe("Only the person who started the room can do that.");
    expect(stageRefusalText("not_host")).toBe("Only a host of this room can do that.");
    expect(stageRefusalText('new row violates row-level security policy for table "stage_invites"')).toBe(
      "Only a host of this room can do that."
    );
  });

  it("uses the sentence the database sent, when it sent one", () => {
    expect(stageRefusalText("banned_from_room: You have been removed from this room by the host.")).toBe(
      "You have been removed from this room by the host."
    );
    expect(stageRefusalText("account_suspended: Your account is suspended.")).toBe("Your account is suspended.");
  });

  it("covers a room that ended, paused requests and someone who left", () => {
    expect(stageRefusalText("room_not_active")).toBe("This room has ended.");
    expect(stageRefusalText("requests_locked")).toBe("The host has paused requests to speak.");
    expect(stageRefusalText("not_in_room")).toBe("They've left the room.");
    expect(stageRefusalText("banned_from_room")).toBe("They were removed from this room.");
  });

  it("passes on anything it doesn't know", () => {
    expect(stageRefusalText("Failed to fetch")).toBe("Failed to fetch");
  });
});

describe("deriveStageRole", () => {
  const room = { host_id: HOST };
  it("takes an explicit host, co-host or speaker as said", () => {
    expect(deriveStageRole(seat("a", { stage_role: "speaker" }), room)).toBe("speaker");
    expect(deriveStageRole(seat("a", { stage_role: "cohost" }), room)).toBe("cohost");
    expect(deriveStageRole(seat("a", { stage_role: "host" }), room)).toBe("host");
  });
  it("makes the room's owner the host, and a debater a speaker, when the row only carries the default", () => {
    expect(deriveStageRole(seat(HOST), room)).toBe("host");
    expect(deriveStageRole(seat("a", { role: "debater" }), room)).toBe("speaker");
  });
  it("leaves everyone else in the audience", () => {
    expect(deriveStageRole(seat("a"), room)).toBe("audience");
    expect(deriveStageRole(seat("a", { stage_role: null }), room)).toBe("audience");
  });
});

describe("the line: who is waiting, and in what order", () => {
  const room = { host_id: HOST, stage_mode: "queue", mic_user_id: null };

  it("orders hands by when they went up, earliest first", () => {
    const people = [seat("c", { hand_raised_at: at(30) }), seat("a", { hand_raised_at: at(10) }), seat("b", { hand_raised_at: at(20) })];
    expect(ids(handsUp(people, room))).toEqual(["a", "b", "c"]);
  });

  it("breaks a tie the way the database does, by user id", () => {
    const people = [seat("zed", { hand_raised_at: at(10) }), seat("amy", { hand_raised_at: at(10) })];
    expect(ids(sortRequests(people))).toEqual(["amy", "zed"]);
    expect(ids(handsUp(people, room))).toEqual(["amy", "zed"]);
  });

  it("drops someone who lowers their hand, and puts them at the back when they raise it again", () => {
    const first = [seat("a", { hand_raised_at: at(10) }), seat("b", { hand_raised_at: at(20) }), seat("c", { hand_raised_at: at(30) })];
    expect(ids(handsUp(first, room))).toEqual(["a", "b", "c"]);
    const lowered = [seat("a"), first[1], first[2]];
    expect(ids(handsUp(lowered, room))).toEqual(["b", "c"]);
    const again = [seat("a", { hand_raised_at: at(40) }), first[1], first[2]];
    expect(ids(handsUp(again, room))).toEqual(["b", "c", "a"]);
  });

  it("drops someone the host dismissed (their hand is lowered for them)", () => {
    const people = [seat("a", { hand_raised_at: null }), seat("b", { hand_raised_at: at(20) })];
    expect(ids(handsUp(people, room))).toEqual(["b"]);
  });

  it("leaves out whoever is at the mic, on the stage, or gone", () => {
    const people = [
      seat("mic", { hand_raised_at: at(1), stage_role: "speaker" }),
      seat("spk", { hand_raised_at: at(2), stage_role: "speaker" }),
      seat("co", { hand_raised_at: at(3), stage_role: "cohost" }),
      seat(HOST, { hand_raised_at: at(4) }),
      seat("left", { hand_raised_at: at(5), left_at: at(50) }),
      seat("deb", { hand_raised_at: at(6), role: "debater" }),
      seat("a", { hand_raised_at: at(7) }),
    ];
    expect(ids(handsUp(people, { ...room, mic_user_id: "mic" }))).toEqual(["a"]);
  });

  it("moves everyone up one when the front of the line is brought to the mic", () => {
    const before = [seat("a", { hand_raised_at: at(10) }), seat("b", { hand_raised_at: at(20) }), seat("c", { hand_raised_at: at(30) })];
    /* advance_speaker_queue: the front becomes a speaker, their hand
       cleared, and holds the mic. */
    const after = [seat("a", { stage_role: "speaker" }), before[1], before[2]];
    expect(ids(handsUp(after, { ...room, mic_user_id: "a" }))).toEqual(["b", "c"]);
  });
});

describe("one way up per room", () => {
  const people = [seat("a", { hand_raised_at: at(10) }), seat("b"), seat("m", { stage_role: "speaker" })];

  it("reads the room's mode, and nothing else, as a mode", () => {
    expect(stageMode({ stage_mode: "queue" })).toBe("queue");
    expect(stageMode({ stage_mode: "panel" })).toBe("panel");
    expect(stageMode({ stage_mode: "open" })).toBeNull();
    expect(stageMode({})).toBeNull();
    expect(stageMode(null)).toBeNull();
  });

  it("queue: a raised hand walks into the aisle and leaves its seat", () => {
    const room = { host_id: HOST, stage_mode: "queue", mic_user_id: "m" };
    expect(runsLine(room)).toBe(true);
    expect(ids(aisleLine(people, room))).toEqual(["a"]);
    expect(outOfSeat(people[0], room)).toBe(true);
    expect(outOfSeat(people[1], room)).toBe(false);
    expect(outOfSeat(people[2], room)).toBe(true); // at the mic
  });

  it("panel: a raised hand stays seated, and is still a request for the host", () => {
    const room = { host_id: HOST, stage_mode: "panel", mic_user_id: null };
    expect(runsLine(room)).toBe(false);
    expect(aisleLine(people, room)).toEqual([]);
    expect(outOfSeat(people[0], room)).toBe(false);
    expect(ids(handsUp(people, room))).toEqual(["a"]);
  });

  it("a database without the column keeps the line, as before", () => {
    const room = { host_id: HOST, mic_user_id: null, stage_mode: undefined };
    expect(runsLine(room)).toBe(true);
    expect(ids(aisleLine(people, room))).toEqual(["a"]);
  });
});

describe("inviteTimeLeft", () => {
  const sent = Date.UTC(2026, 11, 13, 20, 0, 0);
  const iso = new Date(sent).toISOString();

  it("is two minutes for an invite just sent", () => {
    expect(inviteTimeLeft(iso, sent)).toBe(INVITE_OPEN_MS);
    expect(INVITE_OPEN_MS).toBe(120_000);
  });
  it("counts down", () => {
    expect(inviteTimeLeft(iso, sent + 45_000)).toBe(75_000);
  });
  it("is nothing once two minutes have passed", () => {
    expect(inviteTimeLeft(iso, sent + 120_000)).toBe(0);
    expect(inviteTimeLeft(iso, sent + 600_000)).toBe(0);
  });
  it("treats a time ahead of this device's clock as just sent", () => {
    expect(inviteTimeLeft(iso, sent - 30_000)).toBe(INVITE_OPEN_MS);
  });
  it("gives the whole window when the time is unknown", () => {
    expect(inviteTimeLeft(null, sent)).toBe(INVITE_OPEN_MS);
    expect(inviteTimeLeft("not a date", sent)).toBe(INVITE_OPEN_MS);
  });
});
