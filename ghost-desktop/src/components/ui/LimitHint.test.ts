/**
 * Unit tests for the pure LimitHint copy selector. Node env, no DOM.
 *
 * Only the pure function is tested here; the React component is verified via the
 * production build. Importing the module is safe under node because the one-time
 * style injection guards on `typeof document`.
 */

import { describe, it, expect } from "vitest";
import { limitHintCopy } from "./LimitHint";

describe("limitHintCopy", () => {
  it("defaults to the moderate wording", () => {
    expect(limitHintCopy().label).toBe("Uses more of your limit");
    expect(limitHintCopy("moderate").label).toBe("Uses more of your limit");
  });

  it("softens the label for light intensity", () => {
    expect(limitHintCopy("light").label).toBe("Uses a bit more");
  });

  it("strengthens the label for heavy intensity", () => {
    expect(limitHintCopy("heavy").label).toBe("Uses noticeably more");
  });

  it("always explains WHY in plain language mentioning the limit", () => {
    for (const i of ["light", "moderate", "heavy"] as const) {
      const { why } = limitHintCopy(i);
      expect(why.length).toBeGreaterThan(0);
      expect(why.toLowerCase()).toContain("model call");
      expect(why.toLowerCase()).toContain("limit");
    }
  });

  it("lets a caller override the reason", () => {
    const { why } = limitHintCopy("heavy", "Each voice turn is another model call.");
    expect(why).toBe("Each voice turn is another model call.");
  });

  it("ignores a blank reason override and falls back to the default", () => {
    const def = limitHintCopy("moderate").why;
    expect(limitHintCopy("moderate", "   ").why).toBe(def);
  });

  it("never uses an em dash in user-facing copy", () => {
    for (const i of ["light", "moderate", "heavy"] as const) {
      const c = limitHintCopy(i);
      expect(c.label).not.toContain("—");
      expect(c.why).not.toContain("—");
    }
  });
});
