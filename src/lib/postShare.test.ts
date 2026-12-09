import { describe, expect, it } from "vitest";
import { messagePreview, postSharePath, readShared, shareMessage } from "./postShare";

const ID = "522b8ba5-7359-4ff4-94aa-70db8effdca9";
const CID = "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0";
const SITE = "https://agorasphere.net";

describe("shareMessage", () => {
  it("is the link alone without a note", () => {
    expect(shareMessage(SITE, postSharePath(ID))).toBe(`${SITE}/posts/${ID}`);
  });
  it("puts the note first, the link on its own line", () => {
    expect(shareMessage(SITE, postSharePath(ID), "  look at this ")).toBe(`look at this\n${SITE}/posts/${ID}`);
  });
});

describe("readShared", () => {
  it("reads back a shared post", () => {
    expect(readShared(shareMessage(SITE, postSharePath(ID)))).toEqual({ note: "", thing: { kind: "post", postId: ID, commentId: null } });
    expect(readShared(shareMessage("http://localhost:3000", postSharePath(ID), "wow"))?.note).toBe("wow");
  });
  it("reads a shared comment", () => {
    expect(readShared(shareMessage(SITE, postSharePath(ID, CID)))?.thing).toEqual({ kind: "post", postId: ID, commentId: CID });
  });
  it("reads a shared recording, by either of its addresses", () => {
    expect(readShared(`${SITE}/replays/salar-fca57d9e`)?.thing).toEqual({ kind: "recording", param: "salar-fca57d9e" });
    expect(readShared(`${SITE}/agora/should-we-fca57d9e`)?.thing).toEqual({ kind: "recording", param: "should-we-fca57d9e" });
  });
  it("reads a shared clip", () => {
    expect(readShared(`${SITE}/clips/${ID}`)?.thing).toEqual({ kind: "clip", clipId: ID });
  });
  it("ignores ordinary messages, links mid-message, bare paths and other sites", () => {
    expect(readShared("hello")).toBeNull();
    expect(readShared(null)).toBeNull();
    expect(readShared(`${SITE}/posts/${ID} what do you think?`)).toBeNull();
    expect(readShared(`/posts/${ID}`)).toBeNull();
    expect(readShared(`${SITE}/posts/not-an-id`)).toBeNull();
    expect(readShared(`https://example.com/posts/${ID}`)).toBeNull();
    expect(readShared(`${SITE}/feed`)).toBeNull();
  });
});

describe("messagePreview", () => {
  it("names what was shared instead of showing its URL", () => {
    expect(messagePreview(shareMessage(SITE, postSharePath(ID)))).toBe("Shared a post");
    expect(messagePreview(shareMessage(SITE, postSharePath(ID), "this one"))).toBe("this one · Shared a post");
    expect(messagePreview(shareMessage(SITE, postSharePath(ID, CID)))).toBe("Shared a comment");
    expect(messagePreview(`${SITE}/replays/salar-fca57d9e`)).toBe("Shared a video");
    expect(messagePreview(`${SITE}/clips/${ID}`)).toBe("Shared a clip");
  });
  it("leaves other messages alone", () => {
    expect(messagePreview("see you there")).toBe("see you there");
    expect(messagePreview(null)).toBe("");
  });
});
