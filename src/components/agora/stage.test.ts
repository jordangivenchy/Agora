import { describe, expect, it } from "vitest";
import { missingFunction, stageRefusalText } from "./stage";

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
