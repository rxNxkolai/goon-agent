import { describe, it, expect } from "vitest";
import {
  matchSlashHints,
  buildOverlayChatPayload,
  canSendOverlay,
  genOverlayRequestId,
  OVERLAY_SLASH_HINTS,
  type OverlaySendInput,
} from "./overlayPayload";

function baseInput(over: Partial<OverlaySendInput> = {}): OverlaySendInput {
  return {
    prompt: "",
    model: null,
    provider: null,
    agent: null,
    screenB64: null,
    files: [],
    ...over,
  };
}

describe("matchSlashHints", () => {
  it("returns nothing when the text is not a slash command", () => {
    expect(matchSlashHints("hello")).toEqual([]);
    expect(matchSlashHints("")).toEqual([]);
  });

  it("returns all hints when the text is exactly a slash", () => {
    expect(matchSlashHints("/")).toEqual(OVERLAY_SLASH_HINTS);
  });

  it("filters hints by prefix", () => {
    const hits = matchSlashHints("/mo");
    expect(hits.length).toBe(1);
    expect(hits[0].token).toBe("/model");
  });

  it("stops showing hints once a space is typed (command is chosen)", () => {
    expect(matchSlashHints("/model gpt-4o")).toEqual([]);
  });
});

describe("buildOverlayChatPayload", () => {
  it("always includes a trimmed message, request id, and overlay source", () => {
    const p = buildOverlayChatPayload(baseInput({ prompt: "  do a thing  " }), "req-1");
    expect(p.message).toBe("do a thing");
    expect(p.request_id).toBe("req-1");
    expect(p.source).toBe("overlay");
    expect(p.autonomy_mode).toBe("ASK_ALWAYS");
  });

  it("adds model_selection only when a model or provider is set", () => {
    const without = buildOverlayChatPayload(baseInput({ prompt: "hi" }), "r");
    expect(without.model_selection).toBeUndefined();
    const withModel = buildOverlayChatPayload(
      baseInput({ prompt: "hi", model: "gpt-4o", provider: "openai" }),
      "r",
    );
    expect(withModel.model_selection).toEqual({ provider: "openai", model: "gpt-4o" });
  });

  it("adds agent_context only when an agent is chosen", () => {
    const p = buildOverlayChatPayload(
      baseInput({ prompt: "hi", agent: { id: "a1", name: "Scout", role: "researcher" } }),
      "r",
    );
    expect(p.agent_context).toEqual({ id: "a1", name: "Scout", role: "researcher" });
  });

  it("includes screen_b64 only when a screen capture is present", () => {
    const without = buildOverlayChatPayload(baseInput({ prompt: "hi" }), "r");
    expect(without.screen_b64).toBeUndefined();
    const withScreen = buildOverlayChatPayload(
      baseInput({ prompt: "hi", screenB64: "data:image/png;base64,AAAA" }),
      "r",
    );
    expect(withScreen.screen_b64).toBe("data:image/png;base64,AAAA");
  });

  it("includes attachments only when files are present", () => {
    const meta = { filename: "notes.txt", content_type: "text/plain", size_bytes: 12, content_text: "hello" };
    const p = buildOverlayChatPayload(baseInput({ prompt: "summarize", files: [meta] }), "r");
    expect(p.attachments).toEqual([meta]);
  });
});

describe("canSendOverlay", () => {
  it("is false for an empty prompt with no files or screen", () => {
    expect(canSendOverlay({ prompt: "   ", files: [], screenB64: null })).toBe(false);
  });

  it("is true with a prompt", () => {
    expect(canSendOverlay({ prompt: "go", files: [], screenB64: null })).toBe(true);
  });

  it("is true with only a file", () => {
    const meta = { filename: "a.txt", content_type: "text/plain", size_bytes: 1 };
    expect(canSendOverlay({ prompt: "", files: [meta], screenB64: null })).toBe(true);
  });

  it("is true with only a screen capture", () => {
    expect(canSendOverlay({ prompt: "", files: [], screenB64: "data:image/png;base64,AA" })).toBe(true);
  });
});

describe("genOverlayRequestId", () => {
  it("returns a non-empty unique-ish string", () => {
    const a = genOverlayRequestId();
    const b = genOverlayRequestId();
    expect(a.length).toBeGreaterThan(0);
    expect(a).not.toBe(b);
  });
});
