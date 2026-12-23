import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getCard } from "@/shared/data/cards";
import { lounges } from "@/shared/data/lounges";
import { loungeCheckIn } from "@/shared/data/travel/lounge-check-in";
import { accessFor } from "@/shared/lib/lounge-access";
import { checkInFor } from "@/shared/lib/lounge-check-in";

const lounge = (id: string) => {
  const l = lounges.find((x) => x.id === id);
  assert.ok(l, `no lounge ${id}`);
  return l;
};
const withCard = (id: string, card: string) => checkInFor(lounge(id), accessFor(lounge(id), [getCard(card)!]));

describe("lounge check-in", () => {
  it("opens the Amex app at that very lounge, or its page on the Amex website", () => {
    assert.deepEqual(checkInFor(lounge("centurion-atl-e"), "any card"), {
      by: "amex",
      appUrl: "amexapp://loungeFinder?airport=ATL&loungeId=KF4QDCUsaM",
      webUrl: "https://queue.americanexpress.com/web/ATL_CENTURION_LOUNGE",
      opens: "3 hours before your flight, or 5 before a connecting one",
      cards: "U.S. Amex cards that get you in",
    });
  });

  it("tells the Sidecar from the Centurion Lounge next to it", () => {
    const [sidecar, main] = ["centurion-sidecar-las-d", "centurion-las-d"].map((id) => checkInFor(lounge(id), "any card"));
    assert.ok(sidecar?.by === "amex" && main?.by === "amex");
    assert.notEqual(sidecar.appUrl, main.appUrl);
    assert.notEqual(sidecar.webUrl, main.webUrl);
    assert.equal(sidecar.opens, "90 minutes before your flight");
  });

  it("is offered in the app alone where Amex has no page for it", () => {
    for (const id of ["centurion-hnd-t3", "escape-msp-t1"]) {
      const checkIn = checkInFor(lounge(id), "any card");
      assert.ok(checkIn?.by === "amex");
      assert.match(checkIn.appUrl, /^amexapp:/);
      assert.equal(checkIn.webUrl, null);
    }
  });

  it("isn't offered at Centurion Lounges that don't take it", () => {
    for (const id of ["centurion-mex-t2", "centurion-syd-t1", "centurion-eze-a"]) assert.equal(checkInFor(lounge(id), "any card"), null, id);
  });

  it("needs an Amex card that opens the lounge, not another card's Priority Pass", () => {
    assert.ok(withCard("centurion-atl-e", "amex-platinum"));
    assert.ok(withCard("escape-phx-t3", "amex-platinum"));
    assert.ok(accessFor(lounge("escape-phx-t3"), [getCard("chase-sapphire-reserve")!]).length, "Priority Pass opens it");
    assert.equal(withCard("escape-phx-t3", "chase-sapphire-reserve"), null);
    assert.equal(withCard("centurion-atl-e", "chase-sapphire-reserve"), null);
  });

  it("is for Platinum cards only at Escape Lounges, which a Delta Reserve card opens too", () => {
    assert.ok(accessFor(lounge("escape-msp-t1"), [getCard("amex-delta-reserve")!]).length, "the Delta Reserve opens it");
    assert.equal(withCard("escape-msp-t1", "amex-delta-reserve"), null);
    assert.ok(withCard("centurion-atl-e", "amex-delta-reserve"));
    for (const id of loungeCheckIn.cardsAtEscapeLounges) assert.ok(withCard("escape-msp-t1", id), id);
    const anyone = checkInFor(lounge("escape-msp-t1"), "any card");
    assert.ok(anyone?.by === "amex" && anyone.cards === "U.S. Platinum cards" && anyone.opens === null);
  });

  it("points Sky Club visitors to Delta's app", () => {
    assert.deepEqual(withCard("delta-sky-club-atl-b", "amex-delta-reserve"), { by: "delta", appUrl: "https://www.delta.com/app" });
    assert.equal(withCard("delta-sky-club-atl-b", "chase-sapphire-reserve"), null);
  });

  it("names real lounges, each with its own ids at its own airport", () => {
    const entries = Object.entries(loungeCheckIn.amex);
    for (const [id, { appId, webPage }] of entries) {
      const l = lounge(id);
      assert.ok(["centurion", "escape"].includes(l.network), id);
      assert.match(appId, /^[A-Za-z0-9]{10}$/, id);
      if (webPage) assert.match(webPage, new RegExp(`^${l.airportCode}_CENTURION_(LOUNGE|SIDECAR)$`), id);
    }
    const pages = entries.flatMap(([, { webPage }]) => webPage ?? []);
    assert.equal(new Set(entries.map(([, { appId }]) => appId)).size, entries.length);
    assert.equal(new Set(pages).size, pages.length);
  });
});
