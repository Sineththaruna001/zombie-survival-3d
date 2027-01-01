import { describe, expect, it } from "vitest";
import { isRude } from "../../src/net/names";
import { cleanName, roomCode } from "../../src/net/protocol";

describe("the name filter", () => {
  it.each(["fuck", "FuCk3r", "f u c k", "f.u.c.k", "sh1t", "$hit", "a$$hole", "fuuuck", "phuck", "n1gger", "H1tler", "big nazi", "KKK"])(
    "refuses %s", (name) => {
      expect(isRude(name)).toBe(true);
      expect(cleanName(name)).toBe("Survivor");
    });

  it.each([
    "Scunthorpe", "Cassidy", "Dickson", "Cockpit", "Cumin", "Torpedo", "Sparks Hit", "Essex", "Hancock", "Assassin", "Peacock",
    "Mona 4", "Sineth", "Kumar", "Nimal", "Kasun", "Fukushima", "A B C", "J J 7", "Nina 2 dam", "නිමල්", "Иван", "李雷"
  ])("allows %s", (name) => {
    expect(isRude(name)).toBe(false);
  });

  it("accepts only real game codes", () => {
    expect(roomCode("BCDFGH")).toBe("BCDFGH");
    for (const bad of ["", "abc", "BCDFG", "BCDFGHJ", "../../", 5, null]) expect(roomCode(bad)).toBeUndefined();
  });
});
