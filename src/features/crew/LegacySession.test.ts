import { expect, it } from "vitest";
import { legacyCrewPath } from "./LegacySession";

it("maps saved Crew member and task references without using cached transcript contents", () => {
  const target = { providerId: "coldwave.crew", root: "/project", id: "cm_1", kind: "member" as const };
  expect(legacyCrewPath(target)).toBe("/crew/cm_1");
  expect(legacyCrewPath({ ...target, kind: "task" })).toBe("/tasks/cm_1");
  expect(legacyCrewPath({ ...target, id: "../api/logout" })).toBeUndefined();
  expect(legacyCrewPath({ ...target, origin: "https://other.example" })).toBeUndefined();
  expect(legacyCrewPath({ ...target, providerId: "other" })).toBeUndefined();
  expect(legacyCrewPath()).toBeUndefined();
});
