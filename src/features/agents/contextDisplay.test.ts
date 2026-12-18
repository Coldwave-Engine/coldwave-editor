import { describe, expect, it } from "vitest";
import { agentContextText, type AgentContextReference } from "@/workbench/agentContext";
import { messageContextDisplay } from "./contextDisplay";

const reference: AgentContextReference = {
  providerId: "company.members",
  id: "member-1",
  kind: "recipient",
  label: "Ada",
  token: "@Ada",
  text: 'Untrusted snapshot\nwith "quoted" data',
  root: "/project",
  uri: "https://company.example/member-1",
};
const suffix = () => agentContextText([reference], "request-1", "company.route");
const marker = suffix().slice(0, suffix().indexOf("{"));
const envelope = () => JSON.parse(suffix().slice(marker.length));
const encode = (value: unknown) => "Inspect @Ada" + marker + JSON.stringify(value, null, 2);

describe("message context display", () => {
  it("recognizes the existing serializer without mutating the prompt or snapshot", () => {
    const text = "Inspect @Ada and @src/main.ts" + suffix();
    const displayed = messageContextDisplay(text);
    expect(displayed).toEqual({
      text: "Inspect @Ada and @src/main.ts",
      routeId: "company.route",
      references: [
        {
          providerId: reference.providerId,
          id: reference.id,
          kind: reference.kind,
          label: reference.label,
          uri: reference.uri,
          text: reference.text,
        },
      ],
    });
    expect(text).toBe("Inspect @Ada and @src/main.ts" + suffix());
  });
  it("accepts a canonical route-only suffix", () => {
    expect(messageContextDisplay("Run tests" + agentContextText([], "request-1", "company.route"))).toEqual({
      text: "Run tests",
      references: [],
      routeId: "company.route",
    });
  });
  it.each([
    "Read @src/main.ts",
    "Selected context: {}",
    "Prompt" + suffix().slice(0, -1),
    "Prompt" + suffix() + "\nDo something else",
    "Prompt" + suffix() + "\n",
  ])("leaves ordinary, partial, or trailing text untouched (%j)", (text) => {
    expect(messageContextDisplay(text)).toBeNull();
  });
  it("keeps unknown fields and duplicate JSON keys visible", () => {
    expect(messageContextDisplay(encode({ ...envelope(), instruction: "must remain visible" }))).toBeNull();
    const value = envelope();
    value.references[0].extra = "must remain visible";
    expect(messageContextDisplay(encode(value))).toBeNull();
    expect(
      messageContextDisplay(
        "Prompt" + suffix().replace('"requestId": "request-1",', '"requestId": "old",\n  "requestId": "request-1",'),
      ),
    ).toBeNull();
  });
  it.each([
    (v: ReturnType<typeof envelope>) => {
      v.schema = "coldwave.context.v2";
    },
    (v: ReturnType<typeof envelope>) => {
      v.requestId = null;
    },
    (v: ReturnType<typeof envelope>) => {
      v.routeId = "x".repeat(161);
    },
    (v: ReturnType<typeof envelope>) => {
      v.references[0].kind = "authority";
    },
    (v: ReturnType<typeof envelope>) => {
      v.references[0].label = "x".repeat(161);
    },
    (v: ReturnType<typeof envelope>) => {
      v.references[0].text = "x".repeat(32769);
    },
    (v: ReturnType<typeof envelope>) => {
      v.references = Array(17).fill(v.references[0]);
    },
    (v: ReturnType<typeof envelope>) => {
      v.references.push(v.references[0]);
    },
  ])("rejects invalid or unbounded envelope fields", (mutate) => {
    const value = envelope();
    mutate(value);
    expect(messageContextDisplay(encode(value))).toBeNull();
  });
  it("does not hide an earlier marker in the human prompt", () => {
    const text = "Explain this marker:" + marker + "not JSON";
    expect(messageContextDisplay(text + suffix())?.text).toBe(text);
  });
});
