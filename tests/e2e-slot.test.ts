import { describe, expect, it } from "vitest";
import { e2eSlot } from "./test-database.ts";

describe("end-to-end slots (S-27)", () => {
  it("keeps the default run on its usual port and database", () => {
    for (const value of ["", "0"]) {
      expect(e2eSlot(value)).toEqual({
        id: 0,
        port: 3100,
        database: "ea_e2e",
        suffix: "",
      });
    }
  });

  it("gives every slot its own port, database and files", () => {
    expect(e2eSlot("12")).toEqual({
      id: 12,
      port: 3112,
      database: "ea_e2e_12",
      suffix: "-12",
    });
  });

  it.each(["-1", "1.5", "100", "ea"])("rejects slot %s", (value) => {
    expect(() => e2eSlot(value)).toThrow("E2E_SLOT");
  });
});
