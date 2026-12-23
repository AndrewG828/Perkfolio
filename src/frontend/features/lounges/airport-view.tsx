"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { AirportNav, NavLink } from "@/shared/data/airport-nav";
import type { Lounge, LoungeNetwork } from "@/shared/data/types";
import { loungeNetworks } from "@/shared/data/networks";
import {
  accessFor,
  airportByCode,
  bigAirports,
  isClosed,
  networksFor,
  refusedAt,
  terminalsAt,
  type LoungeAccessGrant,
} from "@/shared/lib/lounge-access";
import { checkInFor } from "@/shared/lib/lounge-check-in";
import { originGeometry } from "@/shared/lib/airport-map";
import { rankMeasured, type MapStep } from "@/shared/lib/measured-route";
import { checkpointZone, resolvePlace } from "@/shared/lib/place-search";
import {
  checkpointWord,
  clearedAt,
  isConnected,
  joins,
  originAt,
  rankByDistance,
  routeTo,
  nearestNeedsOrigin,
  terminalsSeparate,
  zoneForLounge,
  type Origin,
} from "@/shared/lib/wayfinding";
import { usesMiles } from "@/shared/lib/nearest-airport";
import { shortCardName } from "@/shared/lib/card-name";
import { isoDate } from "@/shared/lib/dates";
import { useHydrated } from "@/frontend/state/wallet-store";
import { cn } from "@/shared/lib/format";
import { AccessPicker, useAccessSelection } from "./access-picker";
import { LoungeRow } from "./lounge-row";
import { LoungeMap } from "./lounge-map";
import { flightsOf, WayDetails, WayList, WayStrip, type LetsYouIn, type LoungeWay, type WayGroup } from "./lounge-ways";
import { MapAppsPanel } from "./map-apps-panel";
import { PlacePicker } from "./place-picker";
import { TerminalMap, type MapRoute, type MapRow } from "./terminal-map";
import { useAirportMap, useMeasuredRoutes } from "./use-airport-map";
import { placeToShare, useLocation, type Spot } from "./use-location";

const LEAST_MAP_IN_SIGHT_PX = 200;

const LONGEST_PLACE = 80;
const placeIn = (sp: URLSearchParams) => (sp.get("from") ?? "").slice(0, LONGEST_PLACE);
const fromAndTo = (sp: URLSearchParams) => JSON.stringify([placeIn(sp), sp.get("to") ?? ""]);
const priorityPassLast = (a: Lounge, b: Lounge) => Number(a.network === "priority-pass") - Number(b.network === "priority-pass");

interface AirportViewProps {
  code: string;
  nav: AirportNav | null;
  photo?: ReactNode;
}

export function AirportView(props: AirportViewProps) {
  const { bfcacheId } = useRouter();
  return <Visit key={bfcacheId} {...props} />;
}

function Visit({ code, nav, photo }: AirportViewProps) {
  const airport = airportByCode.get(code)!;
  const miles = usesMiles(airport);
  const access = useAccessSelection();
  const hydrated = useHydrated();
  const [onlyMine, setOnlyMine] = useState(false);
  const [network, setNetwork] = useState<LoungeNetwork | "all">("all");
  // With no cards to check (an empty wallet, or none chosen yet), show every lounge and every card's rules, as the
  // finder does, rather than "no access" everywhere.
  const checking = access.mode !== "all" && access.selected.length > 0;
  const noCards = access.mode !== "all" && hydrated && access.selected.length === 0;
  const accessKnown = checking && hydrated;
  // Closures have dates: before hydration (no visitor date yet) a listed closure counts as in effect.
  const today = hydrated ? isoDate(new Date()) : null;
  const closed = (l: Lounge) => isClosed(l, today);

  const groups = useMemo(() => terminalsAt(code), [code]);
  const all = useMemo(() => groups.flatMap((g) => g.lounges), [groups]);
  const selectedKey = access.selected.map((c) => c.id).join(",");
  const grants = useMemo(() => {
    const m = new Map<string, LoungeAccessGrant[]>();
    for (const l of all) m.set(l.id, accessFor(l, access.selected));
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, selectedKey]);
  const open = all.filter((l) => !closed(l) && (grants.get(l.id)?.length ?? 0) > 0);
  const closedHere = all.filter(closed);
  // The map pins: a closed lounge gets you nowhere today.
  const openGrants = useMemo(() => {
    const m = new Map<string, LoungeAccessGrant[]>();
    for (const l of all) m.set(l.id, closed(l) ? [] : (grants.get(l.id) ?? []));
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [grants, today]);
  const networksHere = Array.from(new Set(all.flatMap(networksFor)));
  const canEnter = (l: Lounge) => (grants.get(l.id)?.length ?? 0) > 0;
  const inNetwork = (l: Lounge) => network === "all" || networksFor(l).includes(network);
  const visible = (l: Lounge) => inNetwork(l) && (!onlyMine || !checking || (!closed(l) && canEnter(l)));
  const others = bigAirports.filter((a) => a.code !== code).slice(0, 12);

  const params = useSearchParams();
  const [from, setFrom] = useState(() => placeIn(params));
  const [toId, setToId] = useState(() => params.get("to") ?? "");
  const [spot, setSpot] = useState<Spot | null>(null);
  const [isFromPhone, setIsFromPhone] = useState(false);
  const [step, setStep] = useState<number | null>(null);
  const [flat, setFlat] = useState(false);
  const lastAddress = useRef<string | null>(null);
  useEffect(() => {
    const path = window.location.pathname;
    const followAddress = () => {
      const sp = new URLSearchParams(window.location.search);
      const isThisPage = window.location.pathname === path;
      const hasChanged = lastAddress.current !== null && lastAddress.current !== fromAndTo(sp);
      if (!isThisPage || !hasChanged) return false;
      lastAddress.current = fromAndTo(sp);
      setFrom(placeIn(sp));
      setToId(sp.get("to") ?? "");
      setSpot(null);
      setIsFromPhone(false);
      setStep(null);
      return true;
    };
    const writeAddress = () => {
      const sp = new URLSearchParams(window.location.search);
      if (from && !isFromPhone) sp.set("from", from);
      else sp.delete("from");
      if (toId) sp.set("to", toId);
      else sp.delete("to");
      const qs = sp.toString();
      window.history.replaceState(null, "", `${path}${qs ? `?${qs}` : ""}${window.location.hash}`);
      lastAddress.current = fromAndTo(sp);
    };
    window.addEventListener("popstate", followAddress);
    const changedWhileHidden = followAddress();
    if (!changedWhileHidden) writeAddress();
    return () => window.removeEventListener("popstate", followAddress);
  }, [from, toId, isFromPhone]);

  // Memoized on what was typed (the map redraws its route only when the origin or route really changes).
  const resolved = useMemo(() => (nav ? resolvePlace(nav, from, all) : null), [nav, from, all]);
  // Until the traveler gives a gate, show the route from security so directions are always visible.
  const origin = useMemo<Origin | null>(() => {
    if (!nav) return null;
    if (spot) return originAt(spot);
    return resolved?.ok ? resolved.origin : { kind: "landside" };
  }, [nav, resolved, spot]);
  const placeKnown = Boolean(spot || resolved?.ok);
  const zoneName = (id: string) => nav?.zones.find((z) => z.id === id)?.name ?? id;
  const label = spot
    ? `${spot.source === "phone" ? "Your location" : spot.gate ? `Gate ${spot.gate.label}` : "Your spot"} · ${zoneName(spot.zone)}${origin?.kind === "landside" ? ", before security" : ""}`
    : resolved?.ok
      ? resolved.label
      : null;
  const spotZone = spot && !spot.gate && origin?.kind === "gate" ? nav?.zones.find((z) => z.id === spot.zone) : undefined;
  const entryZone = nav && spotZone ? checkpointZone(nav, spotZone) : null;
  const notThroughYet = entryZone?.checkpoint ? { past: clearedAt(entryZone.checkpoint)!, value: `landside:${entryZone.id}` } : null;
  // Before you say where you are, at an airport with more than one checkpoint (or terminals that aren't connected after
  // security), each lounge is timed from its own checkpoint and they tie: the first one isn't "nearest".
  const nearestUnknown = Boolean(nav && origin?.kind === "landside" && !origin.zone && nearestNeedsOrigin(nav));
  const separate = Boolean(nav && terminalsSeparate(nav));
  const stateOf = (l: Lounge): LetsYouIn => (closed(l) ? "closed" : !accessKnown ? "unchecked" : canEnter(l) ? "yes" : "no");

  const picked = all.find((l) => l.id === toId) ?? null;
  const shownPick = picked && visible(picked) ? picked : null;
  const beforeTyping = useRef<{ picked: Lounge | null; placeKnown: boolean } | null>(null);
  const movedTo = (zone?: string, isStillTyping = false) => {
    setStep(null);
    const before = beforeTyping.current ?? { picked, placeKnown };
    beforeTyping.current = isStillTyping ? before : null;
    if (!before.picked) return;
    const isFirstPlace = !before.placeKnown;
    const canWalkToPick = !nav || !zone || routeTo(nav, { kind: "zone", zone }, before.picked)?.reclearsSecurity === false;
    setToId(isFirstPlace || canWalkToPick ? before.picked.id : "");
  };
  const startFromSpot = (s: Spot) => {
    setSpot(s);
    setFrom(placeToShare(s));
    setIsFromPhone(s.source === "phone");
    movedTo(s.zone);
  };

  const map = useAirportMap(code, nav);
  const { routes: measured, pending: timesPending, nothingYet } = useMeasuredRoutes(map.data, nav, origin, all);
  const orderPending = nothingYet && !nearestUnknown;
  const locating = useLocation(code, map.data, nav, miles, {
    isUsed: isFromPhone,
    onFound: startFromSpot,
    onForget: () => {
      if (!isFromPhone) return;
      setSpot(null);
      setFrom("");
      setIsFromPhone(false);
      setStep(null);
    },
  });

  // Closed lounges are never ranked or picked for you (you can still choose one to see where it is).
  const openToday = all.filter((l) => !closed(l));
  const tieOrder = [...openToday].sort(priorityPassLast);
  const ranked: Lounge[] =
    nav && origin
      ? measured
        ? rankMeasured(tieOrder.flatMap((l) => measured.get(l.id) ?? [])).map((m) => m.lounge)
        : rankByDistance(nav, origin, tieOrder).map((r) => r.lounge)
      : [];
  const reachable = ranked.filter(visible);
  const routeOf = (l: Lounge) => measured?.get(l.id)?.route ?? (nav && origin ? routeTo(nav, origin, l) : null);
  const onYourSide = reachable.filter((l) => !routeOf(l)?.otherSide);
  const inListOrder = nearestUnknown ? all.filter((l) => reachable.includes(l)) : reachable;
  const mightLetYouIn = (l: Lounge) => stateOf(l) !== "no";
  const mine = inListOrder.filter(mightLetYouIn);
  const notMine = inListOrder.filter((l) => !mightLetYouIn(l));
  const unreachable = openToday.filter((l) => !ranked.includes(l) && visible(l));
  const isForOtherGates = (l: Lounge) => routeOf(l)?.offLimits === "lounges";
  const closedShown = closedHere.filter(visible);

  const checkInAt = (l: Lounge) => (closed(l) || routeOf(l)?.offLimits ? null : checkInFor(l, accessKnown ? (grants.get(l.id) ?? []) : "any card"));

  const pinNumbers = new Map([...mine, ...notMine].map((l, i) => [l.id, i + 1]));
  const wayOf = (l: Lounge): LoungeWay => {
    const m = measured?.get(l.id);
    const r = routeOf(l);
    const offLimits = r?.offLimits ?? null;
    const timed = (!nearestUnknown || l.id === toId) && !offLimits;
    const approx = m?.approx ?? false;
    const steps: MapStep[] = offLimits ? [] : (m?.steps ?? r?.steps ?? []);
    return {
      lounge: l,
      state: stateOf(l),
      pinNumber: nearestUnknown ? null : (pinNumbers.get(l.id) ?? null),
      minutes: timed ? (m?.minutes ?? r?.minutes ?? null) : null,
      meters: timed ? (m?.meters ?? null) : null,
      approx,
      clears: r?.clears ?? null,
      clearsAfter: r?.clearsAfter ?? null,
      leaves: r?.leaves ?? null,
      offLimits,
      otherSide: r?.otherSide ?? null,
      steps: approx ? steps.map((s) => (s.kind === "arrive" ? { ...s, note: "Exact spot not known: follow the signs" } : s)) : steps,
      cardNames: Array.from(new Set((grants.get(l.id) ?? []).map((g) => shortCardName(g.card.name)))),
      checkIn: checkInAt(l),
    };
  };

  const candidates = !nav ? openToday.filter(visible) : nearestUnknown ? [] : onYourSide;
  const target = shownPick ?? candidates.find(mightLetYouIn) ?? null;
  const mineOutOfReach = nav && accessKnown && !reachable.some(canEnter) ? unreachable.filter(canEnter) : [];
  const route = target ? routeOf(target) : null;
  const selected = target ? wayOf(target) : null;
  const [prevTargetId, setPrevTargetId] = useState(target?.id);
  if (prevTargetId !== target?.id) {
    setPrevTargetId(target?.id);
    setStep(null);
  }
  const usable = nearestUnknown ? [] : reachable.filter(mightLetYouIn).map(wayOf);
  const allPastPassportControl = usable.length > 0 && usable.every((w) => w.otherSide);
  const geo = target ? (measured?.get(target.id)?.geo ?? null) : null;

  const wayGroups: WayGroup[] = [
    { title: null, ways: mine.map(wayOf).filter((w) => !w.otherSide) },
    { title: "Past passport control", ways: mine.map(wayOf).filter((w) => w.otherSide) },
    { title: "Not with your cards", ways: notMine.map(wayOf) },
    { title: "Behind other security checkpoints", ways: unreachable.filter((l) => !isForOtherGates(l)).map(wayOf) },
    { title: "For flights from other gates", ways: unreachable.filter(isForOtherGates).map(wayOf) },
    { title: "Closed for now", ways: closedShown.map(wayOf) },
  ];
  const listed = wayGroups.flatMap((g) => g.ways);

  const startsAt = useMemo(
    () => (measured && map.data && nav && origin?.kind === "gate" && origin.gate && !origin.at ? (originGeometry(map.data, nav, origin)?.startAt ?? null) : null),
    [measured, map.data, nav, origin],
  );
  const missingGateNote =
    origin?.kind !== "gate" || !origin.gate
      ? null
      : startsAt === "zone"
        ? `Gate ${origin.gate.label} isn't on the map yet, so the way starts in the middle of ${zoneName(origin.zone)}.`
        : startsAt === "near-gate"
          ? `Gate ${origin.gate.label} isn't on the map yet, so the way starts by the gates numbered next to it.`
          : null;

  const stage = useRef<HTMLElement>(null);
  const mapBox = useRef<HTMLDivElement>(null);
  const startFromPlace = (value: string, isStillTyping = false) => {
    locating.cancel();
    setIsFromPhone(isFromPhone && value !== "" && value === notThroughYet?.value);
    setSpot(null);
    setFrom(value);
    const next = nav && value ? resolvePlace(nav, value, all) : null;
    movedTo(next?.ok ? next.origin.zone : undefined, isStillTyping);
  };
  const startFromTap = (s: Spot) => {
    locating.cancel();
    startFromSpot(s);
  };
  const pick = (l: Lounge) => {
    beforeTyping.current = null;
    setToId(l.id);
    setStep(null);
    const isMapOutOfSight = mapBox.current && mapBox.current.getBoundingClientRect().bottom < LEAST_MAP_IN_SIGHT_PX;
    if (isMapOutOfSight) stage.current?.scrollIntoView({ block: "start" });
  };
  const showStep = (i: number | null) => {
    setStep(i);
    const box = mapBox.current;
    const isUnderHeader = box && box.getBoundingClientRect().top < parseFloat(getComputedStyle(box).scrollMarginTop);
    if (i !== null && isUnderHeader) box.scrollIntoView({ block: "start" });
  };

  const rows: MapRow[] = nav
    ? nav.zones.map((z, i) => {
        const nextZone = nav.zones[i + 1];
        const isToNext = (l: NavLink) => nextZone !== undefined && joins(l, z.id, nextZone.id);
        const link = route?.links.find(isToNext) ?? nav.links.find(isToNext);
        return {
          id: z.id,
          title: z.name,
          lounges: all.filter((l) => zoneForLounge(nav, l)?.id === z.id),
          next: nextZone ? { link, connected: isConnected(nav, z.id, nextZone.id) } : undefined,
        };
      })
    : groups.map((g) => ({ id: g.terminal, title: g.terminal, lounges: g.lounges }));
  const mapRoute: MapRoute | undefined =
    route && origin && !route.offLimits
      ? {
          zones: new Set(route.zones),
          links: new Set(route.links),
          you:
            origin.kind === "gate"
              ? { row: origin.zone, gate: origin.gate?.number, label: origin.gate?.label ?? "Here" }
              : undefined,
          targetId: target?.id,
        }
      : target
        ? { zones: new Set(), links: new Set(), targetId: target.id }
        : undefined;
  const cardsLine = accessKnown && openToday.length > 0 && (
    <p className="text-[13px] leading-snug text-ink-2">
      Your cards open <strong className="text-navy">{open.length}</strong> of {all.length - closedHere.length} here.{" "}
      <a href="#check-access" className="link">
        Change cards
      </a>
    </p>
  );
  const kind = `${network === "all" ? "" : `${loungeNetworks[network].short} `}lounge`;
  const someOfMineClosed = closedHere.some((l) => inNetwork(l) && canEnter(l));
  const explainList = (): ReactNode => {
    if (!nav) return null;
    if (!listed.length)
      return (
        <>
          {someOfMineClosed ? `The ${kind} your cards open here is closed for now.` : `Your cards don't open any ${kind} here.`}{" "}
          <button
            type="button"
            className="link cursor-pointer font-semibold"
            onClick={() => {
              setNetwork("all");
              setOnlyMine(false);
            }}
          >
            Show every lounge
          </button>
        </>
      );
    if (!openToday.some(visible))
      return `${closedShown.length === 1 ? `The ${kind} here is` : `The ${kind}s here are all`} closed for now. Pick ${closedShown.length === 1 ? "it" : "one"} to see where it is.`;
    if (mineOutOfReach.length)
      return `Your cards open lounges here, but only ${mineOutOfReach.every(isForOtherGates) ? "ones for flights from other gates" : "behind other security checkpoints, which you can't use from where you are"}. Pick any lounge to see where it is.`;
    if (!someOfMineClosed && !reachable.length && unreachable.length && origin?.zone)
      return unreachable.length === 1
        ? `The ${kind} here is in ${zoneForLounge(nav, unreachable[0])?.name ?? unreachable[0].terminal}, and you can't use it from ${zoneName(origin.zone)}. Pick it to see where it is.`
        : `You can't use any of these lounges from ${zoneName(origin.zone)}. Pick one to see where it is.`;
    if (accessKnown && !open.some(visible)) {
      if (someOfMineClosed) return `The ${kind} your cards open here is closed for now. Pick any lounge to see where it is.`;
      return openToday.filter(visible).length === 1 ? `Your cards don't open the ${kind} here. Pick it to see the way.` : `Your cards don't open any ${kind} here. Pick one to see the way.`;
    }
    if (allPastPassportControl)
      return `The ${kind}${usable.length > 1 ? "s" : ""} ${accessKnown ? "your cards open " : ""}here ${usable.length > 1 ? "are" : "is"} past passport control, for flights ${flightsOf(usable[0].otherSide!)}. Pick ${usable.length > 1 ? "one" : "it"} to see the way.`;
    const isOnlyLoungePicked = shownPick && all.length === 1;
    if (nearestUnknown && !isOnlyLoungePicked)
      return (
        <>
          {separate ? `${code}'s terminals aren't all connected after security` : `${code} has more than one ${checkpointWord(nav)}`}, so{" "}
          {openToday.length > 1 ? "the closest lounge" : "the way to the lounge"} depends on {!resolved?.ok ? "where you are" : separate ? "which security you go through" : "which one you go through"}.{" "}
          <strong className="font-semibold">
            {resolved?.ok ? "Pick yours above" : "Say where"}, and we&apos;ll {openToday.length > 1 ? "sort these" : "show it"}.
          </strong>
        </>
      );
    return null;
  };
  const notice = explainList();

  return (
    <div className="bg-canvas">
      {nav && resolved && (
        <section ref={stage} aria-labelledby="closest-title" className="scroll-mt-20 pt-4 lg:pt-6 lg:[@media(max-height:800px)]:pt-4">
          <div className="mx-auto grid w-full max-w-[1440px] gap-3 lg:h-[clamp(520px,calc(100dvh-14.5rem),860px)] lg:grid-cols-[390px_minmax(0,1fr)] lg:grid-rows-[auto_minmax(0,1fr)] lg:gap-0 lg:px-8 lg:[@media(max-height:800px)]:h-[max(440px,calc(100dvh-12rem))]">
            <div className="relative z-20 min-w-0 px-4 lg:[grid-area:1/1/2/2] lg:rounded-tl-xl lg:border-t lg:border-l lg:border-line lg:bg-white lg:p-5 lg:pb-4">
              <PlacePicker
                nav={nav}
                airport={airport}
                lounges={all}
                value={from}
                label={label}
                missingGateNote={missingGateNote}
                result={spot ? { ok: true, origin: origin!, label: label! } : resolved}
                notThroughYet={notThroughYet}
                onPick={startFromPlace}
                locating={locating}
              />
            </div>
            <div ref={mapBox} className="h-[min(50svh,470px)] min-h-[330px] max-lg:[@media(max-height:500px)]:h-[calc(100svh-9rem)] max-lg:[@media(max-height:500px)]:min-h-[200px] scroll-mt-20 px-4 md:scroll-mt-28 lg:[grid-area:1/2/3/3] lg:h-auto lg:min-h-0 lg:px-0 lg:[&>div]:rounded-l-none">
              <LoungeMap
                map={map}
                nav={nav}
                ways={listed}
                selected={selected}
                geo={geo}
                pending={timesPending}
                origin={origin}
                locatedByPhone={spot?.source === "phone"}
                zonesOnWay={route?.zones ?? []}
                miles={miles}
                step={step}
                onStep={setStep}
                onPick={pick}
                onStart={startFromTap}
                route={route}
                grants={openGrants}
                checking={accessKnown}
                flat={flat}
                onFlat={() => setFlat(true)}
              />
            </div>
            <div className="min-w-0 lg:[grid-area:2/1/3/2] lg:flex lg:min-h-0 lg:flex-col lg:rounded-bl-xl lg:border-b lg:border-l lg:border-line lg:bg-white">
              <div className="flex items-end justify-between gap-3 px-4 pt-1 lg:border-t lg:border-line lg:px-5 lg:pt-4 lg:pb-3">
                <div className="min-w-0">
                  <h2 id="closest-title" className="text-base font-semibold text-navy">
                    {all.length === 1 ? `The lounge at ${code}` : nearestUnknown || !reachable.length ? `Lounges at ${code}` : placeKnown ? "Closest lounges" : "Closest lounges after security"}
                  </h2>
                  {cardsLine}
                  {noCards && openToday.length > 0 && (
                    <p className="text-[13px] leading-snug text-ink-2">
                      <a href="#check-access" className="link">
                        Choose your cards
                      </a>{" "}
                      to see which let you in.
                    </p>
                  )}
                </div>
                {networksHere.length > 1 && (
                  <select
                    aria-label="Lounge network"
                    className="h-8 max-w-[9.5rem] shrink-0 cursor-pointer rounded-md border border-line bg-white px-2 text-[13px] font-medium text-ink-2 pointer-coarse:h-10 pointer-coarse:text-base"
                    value={network}
                    onChange={(e) => setNetwork(e.target.value as LoungeNetwork | "all")}
                  >
                    <option value="all">All networks</option>
                    {networksHere.map((n) => (
                      <option key={n} value={n}>
                        {loungeNetworks[n].short}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              {notice && <p className="mx-4 mt-2 rounded-md bg-sky px-3 py-2 text-[13px] leading-snug text-navy lg:mx-5 lg:mt-0 lg:mb-3">{notice}</p>}
              <div data-ways className="hidden min-h-0 flex-1 overflow-y-auto overscroll-contain border-t border-line lg:block">
                <WayList airport={airport} groups={wayGroups} selected={selected} onPick={pick} step={step} onStep={flat ? undefined : showStep} timesPending={timesPending} orderPending={orderPending} miles={miles} />
                <p className="border-t border-line px-5 py-3 text-xs leading-relaxed text-ink-2">
                  Times are estimates{measured ? " at an easy walking pace" : ""}. Follow airport signs; connections can change during construction.{nav.note ? ` ${nav.note}` : ""}
                </p>
              </div>
              <div className="mt-2.5 lg:hidden">
                <WayStrip groups={wayGroups} selected={selected} onPick={pick} timesPending={timesPending} orderPending={orderPending} miles={miles} />
                {selected && !orderPending && (
                  <div className="panel mx-4 mt-2 p-4">
                    <WayDetails airport={airport} way={selected} step={step} onStep={flat ? undefined : showStep} timesPending={timesPending} miles={miles} />
                    <p className="mt-3 border-t border-line pt-3 text-xs leading-relaxed text-ink-2">
                      Times are estimates. Follow airport signs; connections can change during construction.{nav.note ? ` ${nav.note}` : ""}
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>
      )}

      <div className="container-page grid gap-8 py-10 lg:grid-cols-[320px_1fr]">
        <aside className="aside-sticky order-2 min-w-0 space-y-5 lg:order-1">
          <div id="check-access" className="scroll-mt-28">
            <AccessPicker access={access} />
          </div>
          {accessKnown && (
            <div className="panel p-5">
              <p className="text-sm font-semibold text-ink">Your access at {code}</p>
              <p className="mt-2 text-3xl font-semibold text-navy">
                {open.length}{" "}
                <span className="text-base font-normal text-ink-2">
                  of {all.length - closedHere.length} {closedHere.length ? "open lounges" : "lounges"}
                </span>
              </p>
              {closedHere.length > 0 && (
                <p className="mt-1 text-xs text-ink-3">
                  {closedHere.length === 1 ? "1 more is" : `${closedHere.length} more are`} closed for now and not counted.
                </p>
              )}
              {open.length === 0 ? (
                <p className="mt-2 text-sm text-ink-2">None of these cards gets you into an open lounge here.</p>
              ) : (
                <ul className="mt-3 space-y-1.5 text-sm">
                  {open.map((l) => (
                    <li key={l.id}>
                      <a href={`#lounge-${l.id}`} className="flex items-center gap-2 text-ink-2 hover:text-brand">
                        <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: loungeNetworks[l.network].color }} />
                        <span className="truncate">{l.name}</span>
                        <span className="ml-auto shrink-0 text-xs text-ink-3">{l.terminal.split(",")[0]}</span>
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {photo}
        </aside>

        <div className="order-1 min-w-0 space-y-6 lg:order-2">
          {noCards && (
            <p className="rounded-md border border-line bg-white p-3 text-sm text-ink-2">
              {access.mode === "wallet" ? "Your wallet is empty, so every lounge is shown, and guest costs compare every card's rules. " : "No cards chosen yet, so every lounge is shown. "}
              <Link href="/tracker" className="link">
                Add your cards
              </Link>{" "}
              or{" "}
              <a href="#check-access" className="link">
                choose cards
              </a>{" "}
              to see which ones you can get into.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={() => setNetwork("all")} className={cn("chip cursor-pointer", network === "all" && "border-brand bg-sky text-brand")}>
              All networks
            </button>
            {networksHere.map((n) => (
              <button
                key={n}
                onClick={() => setNetwork(n)}
                className={cn("chip cursor-pointer", network === n && "border-brand bg-sky text-brand")}
              >
                <span className="h-2 w-2 rounded-full" style={{ background: loungeNetworks[n].color }} />
                {loungeNetworks[n].short}
              </button>
            ))}
            {checking && (
              <label className="ml-auto flex items-center gap-2 text-sm font-medium text-ink-2">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-[var(--color-brand)]"
                  checked={onlyMine}
                  onChange={(e) => setOnlyMine(e.target.checked)}
                />
                Only lounges I can enter
              </label>
            )}
          </div>

          {!nav && <MapAppsPanel airport={airport} lounges={all} closed={closed} target={target} onPick={(l) => setToId(l.id)} />}

          <TerminalMap
            rows={rows}
            grants={openGrants}
            closed={closed}
            checking={accessKnown}
            visible={visible}
            route={mapRoute}
            onPick={pick}
          />

          <section aria-labelledby="lounge-list-title" className="space-y-4">
            <h2 id="lounge-list-title" className="text-lg font-semibold text-navy">
              Lounges by terminal
            </h2>
            {groups.map((g) => {
              const shown = g.lounges.filter(visible);
              if (shown.length === 0) return null;
              return (
                <div key={g.terminal} className="space-y-3">
                  <h3 className="text-sm font-semibold tracking-wide text-ink-3 uppercase">{g.terminal}</h3>
                  <ul className="space-y-3">
                    {shown.map((l) => (
                      <LoungeRow
                        key={l.id}
                        lounge={l}
                        access={grants.get(l.id) ?? []}
                        refused={accessKnown ? refusedAt(l, access.selected) : []}
                        closed={closed(l)}
                        checking={accessKnown}
                        checkIn={checkInAt(l)}
                        onDirections={() => pick(l)}
                      />
                    ))}
                  </ul>
                </div>
              );
            })}
            <p className="text-xs text-ink-3">
              Access rules change often (guest fees, same-day flight requirements, visit caps). Confirm in your issuer&apos;s app
              before you go.
            </p>
          </section>

          <section>
            <h2 className="mb-3 text-sm font-semibold tracking-wide text-ink-3 uppercase">More big airports</h2>
            <div className="flex flex-wrap gap-2">
              {others.map((a) => (
                <Link key={a.code} href={`/lounges/${a.code}${access.carry}`} className="chip hover:border-brand hover:text-brand">
                  {a.code}
                </Link>
              ))}
              <Link href={`/lounges${access.carry}`} className="chip hover:border-brand hover:text-brand">
                All airports →
              </Link>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
