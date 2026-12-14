import { describe, expect, it } from "vitest";
import { permissionChanges, seatMayPublish, type CallPerson, type StageSeat } from "./stagePermissions";

const HOST = "host-1";
const person = (identity: string, canPublish = false, extra: Partial<CallPerson> = {}): CallPerson => ({
  identity,
  canPublish,
  ...extra,
});
const seat = (user_id: string, stage_role: string | null, role: string | null = "spectator"): StageSeat => ({
  user_id,
  role,
  stage_role,
});

describe("seatMayPublish", () => {
  it("is the stage: a debater, or a speaker, co-host or host", () => {
    expect(seatMayPublish({ role: "debater", stage_role: "audience" })).toBe(true);
    expect(seatMayPublish({ role: "spectator", stage_role: "speaker" })).toBe(true);
    expect(seatMayPublish({ role: "spectator", stage_role: "cohost" })).toBe(true);
    expect(seatMayPublish({ role: "spectator", stage_role: "host" })).toBe(true);
  });

  it("is not the audience, and not someone with no seat", () => {
    expect(seatMayPublish({ role: "spectator", stage_role: "audience" })).toBe(false);
    expect(seatMayPublish({ role: "spectator", stage_role: null })).toBe(false);
    expect(seatMayPublish(null)).toBe(false);
    expect(seatMayPublish(undefined)).toBe(false);
  });
});

describe("permissionChanges", () => {
  it("lets someone just brought up publish, and changes nobody else", () => {
    const people = [person(HOST, true), person("ana"), person("ben"), person("guest-1a2b3c4d")];
    const seats = [seat("ana", "speaker"), seat("ben", "audience")];
    expect(permissionChanges(people, HOST, seats)).toEqual([{ identity: "ana", canPublish: true }]);
  });

  it("takes it back from someone sent to the audience", () => {
    const people = [person(HOST, true), person("ana", true)];
    expect(permissionChanges(people, HOST, [seat("ana", "audience")])).toEqual([
      { identity: "ana", canPublish: false },
    ]);
  });

  it("takes it back from someone who has no seat any more (removed, or left)", () => {
    const people = [person(HOST, true), person("ana", true)];
    expect(permissionChanges(people, HOST, [])).toEqual([{ identity: "ana", canPublish: false }]);
  });

  it("always lets the room's owner publish, whatever their seat says", () => {
    expect(permissionChanges([person(HOST, false)], HOST, [seat(HOST, "audience")])).toEqual([
      { identity: HOST, canPublish: true },
    ]);
  });

  it("swaps the mic when the line moves: one down, one up", () => {
    const people = [person(HOST, true), person("old-mic", true), person("next")];
    const seats = [seat("old-mic", "audience"), seat("next", "speaker")];
    expect(permissionChanges(people, HOST, seats)).toEqual([
      { identity: "old-mic", canPublish: false },
      { identity: "next", canPublish: true },
    ]);
  });

  it("leaves the recorder alone", () => {
    const people = [person("EG_abc", false, { hidden: true, recorder: true }), person("rec", true, { recorder: true })];
    expect(permissionChanges(people, HOST, [])).toEqual([]);
  });

  it("asks for nothing when the call already matches the seats", () => {
    const people = [person(HOST, true), person("ana", true), person("ben"), person("guest-xyz12345")];
    const seats = [seat("ana", "cohost"), seat("ben", "audience")];
    expect(permissionChanges(people, HOST, seats)).toEqual([]);
  });

  it("does nothing for someone on stage who is not in the call", () => {
    expect(permissionChanges([person(HOST, true)], HOST, [seat("away", "speaker")])).toEqual([]);
  });

  it("keeps a debater on, whatever stage_role says", () => {
    const people = [person(HOST, true), person("deb")];
    expect(permissionChanges(people, HOST, [seat("deb", "audience", "debater")])).toEqual([
      { identity: "deb", canPublish: true },
    ]);
  });
});
