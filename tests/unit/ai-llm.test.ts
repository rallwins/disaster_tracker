import { describe, expect, it, vi, beforeEach } from "vitest";

const create = vi.fn();
vi.mock("server-only", () => ({}));
vi.mock("@/lib/ai/llm", () => ({
  AI_MODEL: "test-model",
  BRIEF_CACHE_VERSION: "test-model/brief-v2",
  getLlm: () => ({ chat: { completions: { create } } }),
}));

import { generateBrief } from "@/lib/ai/brief";
import { interpretQuery } from "@/lib/ai/nlSearch";
import type { DisasterEvent } from "@/lib/types";

const event = { id: "usgs:x", providerId: "usgs", providerEventId: "x", title: "M 5", description: "", hazardType: "earthquake", severity: "moderate", severityBasis: "magnitude", status: "resolved", statusBasis: "feed", locationName: "Somewhere", latitude: 1, longitude: 2, eventTimestamp: "2026-11-28T00:00:00Z", sourceUpdatedAt: "2026-11-28T00:00:00Z", ingestedAt: "x", sourceUrl: "https://x", verificationStatus: "official", dataQuality: "ok" } as DisasterEvent;

beforeEach(() => create.mockReset());

describe("generateBrief", () => {
  it("returns a clamped brief from valid JSON and sends the record inside tags", async () => {
    create.mockResolvedValue({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ summary: "S", impact: "I", preparedness: ["Stay informed"], limitations: "L" }) } }] });
    const b = await generateBrief(event, "USGS");
    expect(b).toMatchObject({ summary: "S", impact: "I", preparedness: ["Stay informed"], limitations: "L", generatedBy: "test-model" });
    const sent = create.mock.calls[0][0];
    expect(sent.response_format.type).toBe("json_schema");
    expect(sent.messages[1].content).toContain("<record>");
  });

  it("rejects malformed JSON, wrong shape, truncation and empty output", async () => {
    create.mockResolvedValueOnce({ choices: [{ finish_reason: "stop", message: { content: "not json" } }] });
    await expect(generateBrief(event, "USGS")).rejects.toThrow("malformed JSON");
    create.mockResolvedValueOnce({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ summary: 1 }) } }] });
    await expect(generateBrief(event, "USGS")).rejects.toThrow("wrong shape");
    create.mockResolvedValueOnce({ choices: [{ finish_reason: "length", message: { content: "{" } }] });
    await expect(generateBrief(event, "USGS")).rejects.toThrow("incomplete");
    create.mockResolvedValueOnce({ choices: [{ finish_reason: "stop", message: { content: null } }] });
    await expect(generateBrief(event, "USGS")).rejects.toThrow("no brief");
  });
});

describe("interpretQuery", () => {
  it("maps a valid tool call to app filters", async () => {
    create.mockResolvedValue({ choices: [{ message: { tool_calls: [{ type: "function", function: { name: "set_incident_filters", arguments: JSON.stringify({ hazards: ["wildfire"], severities: [], status: "active", window: "7d", keywords: "Chile" }) } }] } }] });
    expect(await interpretQuery("active fires in Chile this week")).toEqual({ hazards: ["wildfire"], severities: [], providers: [], status: "active", window: "7d", q: "Chile" });
    expect(create.mock.calls[0][0].tool_choice.function.name).toBe("set_incident_filters");
  });

  it("rejects missing tool calls, bad JSON and out-of-enum values", async () => {
    create.mockResolvedValueOnce({ choices: [{ message: { content: "sure" } }] });
    await expect(interpretQuery("x")).rejects.toThrow("could not be interpreted");
    create.mockResolvedValueOnce({ choices: [{ message: { tool_calls: [{ type: "function", function: { name: "set_incident_filters", arguments: "{" } }] } }] });
    await expect(interpretQuery("x")).rejects.toThrow("could not be interpreted");
    create.mockResolvedValueOnce({ choices: [{ message: { tool_calls: [{ type: "function", function: { name: "set_incident_filters", arguments: JSON.stringify({ hazards: ["meteor"], severities: [], status: "all", window: "all", keywords: "" }) } }] } }] });
    await expect(interpretQuery("x")).rejects.toThrow("could not be interpreted");
  });
});
