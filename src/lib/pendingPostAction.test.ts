import { describe, expect, it } from "vitest";
import { requestPostAction, takePendingPostAction } from "./pendingPostAction";

describe("pendingPostAction", () => {
  it("hands the action to that post once", () => {
    requestPostAction("a", "edit");
    expect(takePendingPostAction("b")).toBeNull();
    expect(takePendingPostAction("a")).toBe("edit");
    expect(takePendingPostAction("a")).toBeNull();
  });

  it("keeps only the latest request", () => {
    requestPostAction("a", "edit");
    requestPostAction("b", "edit");
    expect(takePendingPostAction("a")).toBeNull();
    expect(takePendingPostAction("b")).toBe("edit");
  });
});
