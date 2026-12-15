import { expect, it } from "vitest";
import { postImageProblem } from "./postImages";

const MB = 1024 * 1024;

it("takes a phone's full-size photo, which is shrunk before it goes up", () => {
  expect(postImageProblem({ size: 14 * MB, type: "image/jpeg" })).toBeNull();
  expect(postImageProblem({ size: 41 * MB, type: "image/png" })).toMatch(/40 MB/);
});

it("holds a GIF to what the bucket takes, since it goes up as it is", () => {
  expect(postImageProblem({ size: 5 * MB, type: "image/gif" })).toBeNull();
  expect(postImageProblem({ size: 6 * MB, type: "image/gif" })).toMatch(/5 MB/);
});
