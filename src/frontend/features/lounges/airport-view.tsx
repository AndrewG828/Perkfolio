"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { AirportNav } from "@/shared/data/airport-nav";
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
import { originGeometry } from "@/shared/lib/airport-map";
import { rankMeasured, type MapStep } from "@/shared/lib/measured-route";
import { checkpointZone, resolvePlace } from "@/shared/lib/place-search";
import {
  checkpointWord,
  clearedAt,
  isConnected,
  linkKey,
  originAt,
  rankByDistance,
  routeTo,
  nearestNeedsOrigin,
  terminalsSeparate,
  zoneForLounge,
  type Origin,
} from "@/shared/lib/wayfinding";
import { shortCardName } from "@/shared/lib/card-name";
import { isoDate } from "@/shared/lib/dates";
import { useHydrated } from "@/frontend/state/wallet-store";
import { cn } from "@/shared/lib/format";
import { AccessPicker, useAccessSelection } from "./access-picker";
import { LoungeRow } from "./lounge-row";
import { LoungeMap } from "./lounge-map";
import { flightsOf, WayDetails, WayList, WayStrip, type LoungeWay, type WayGroup, type WayState } from "./lounge-ways";
import { MapAppsPanel } from "./map-apps-panel";
import { PlacePicker } from "./place-picker";
import { TerminalMap, type MapRoute, type MapRow } from "./terminal-map";
import { useAirportMap, useMeasuredRoutes } from "./use-airport-map";
import { useLocation, type Spot } from "./use-location";

const inAddress = (sp: URLSearchParams) => JSON.stringify([sp.get("from") ?? "", sp.get("to") ?? ""]);

interface AirportViewProps {
  code: string;
  nav: AirportNav | null;
  photo?: ReactNode;
}

/**
 * The airport's page starts afresh each time it's opened: the router keeps pages you've left as they were, so searching
 * for another gate here would otherwise find the last one still in the box. Going Back still finds everything in place.
 */
export function AirportView(props: AirportViewProps) {
  const { bfcacheId } = useRouter();
  return <Visit key={bfcacheId} {...props} />;
}

/**
 * One airport: say where you are and see the closest lounges, with the way to any of them on a 3D map; then which ones
 * your cards open, the concourse overview and the full list.
 */
function Visit({ code, nav, photo }: AirportViewProps) {
  const airport = airportByCode.get(code)!;
  const miles = airport.country === "United States";
  const access = useAccessSelection();
  const hydrated = useHydrated();
  const [onlyMine, setOnlyMine] = useState(false);
  const [network, setNetwork] = useState<LoungeNetwork | "all">("all");
  // With no cards to check (an empty wallet, or none chosen yet), show every lounge and every card's rules, as the
  // finder does, rather than "no access" everywhere.
  const checking = access.mode !== "all" && access.selected.length > 0;
  const noCards = access.mode !== "all" && hydrated && access.selected.length === 0;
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

  // --- Where you are, and where to ---------------------------------------------------------------------------
  const params = useSearchParams();
  const [from, setFrom] = useState(() => params.get("from") ?? "");
  const [toId, setToId] = useState(() => params.get("to") ?? "");
  /** An exact spot, tapped on the map or from the phone. It stays here: the address bar only gets a tapped gate or zone. */
  const [spot, setSpot] = useState<Spot | null>(null);
  const [step, setStep] = useState<number | null>(null);
  const [flat, setFlat] = useState(false);
  const written = useRef<string | null>(null);
  useEffect(() => {
    const path = window.location.pathname;
    const follow = () => {
      const sp = new URLSearchParams(window.location.search);
      if (window.location.pathname !== path || written.current === null || written.current === inAddress(sp)) return false;
      written.current = inAddress(sp);
      setFrom(sp.get("from") ?? "");
      setToId(sp.get("to") ?? "");
      setSpot(null);
      setStep(null);
      return true;
    };
    window.addEventListener("popstate", follow);
    if (!follow()) {
      const sp = new URLSearchParams(window.location.search);
      if (from) sp.set("from", from);
      else sp.delete("from");
      if (toId) sp.set("to", toId);
      else sp.delete("to");
      const qs = sp.toString();
      window.history.replaceState(null, "", `${path}${qs ? `?${qs}` : ""}${window.location.hash}`);
      written.current = inAddress(sp);
    }
    return () => window.removeEventListener("popstate", follow);
  }, [from, toId]);

  // Memoized on what was typed (the map redraws its route only when the origin or route really changes).
  const resolved = useMemo(() => (nav ? resolvePlace(nav, from, all) : null), [nav, from, all]);
  // Until the traveler says where they are, routes start at security so there's always a way to show.
  const origin = useMemo<Origin | null>(() => {
    if (!nav) return null;
    if (spot) return originAt(nav, spot);
    return resolved?.ok ? resolved.origin : { kind: "landside" };
  }, [nav, resolved, spot]);
  const known = Boolean(spot || resolved?.ok);
  const zoneName = (id: string) => nav?.zones.find((z) => z.id === id)?.name ?? id;
  const label = spot
    ? `${spot.source === "phone" ? "Your location" : spot.gate ? `Gate ${spot.gate.label}` : "Your spot"} · ${zoneName(spot.zone)}${origin?.kind === "landside" ? ", before security" : ""}`
    : resolved?.ok
      ? resolved.label
      : null;
  const spotZone = spot && !spot.gate && origin?.kind === "gate" ? nav?.zones.find((z) => z.id === spot.zone) : undefined;
  const checkpoint = nav && spotZone ? checkpointZone(nav, spotZone) : null;
  // Before you say where you are, at an airport with more than one checkpoint (or terminals that aren't connected after
  // security), each lounge is timed from its own checkpoint and they tie: the first one isn't "nearest".
  const nearestUnknown = Boolean(nav && origin?.kind === "landside" && !origin.zone && nearestNeedsOrigin(nav));
  const separate = Boolean(nav && terminalsSeparate(nav));
  const stateOf = (l: Lounge): WayState => (closed(l) ? "closed" : !checking || !hydrated ? "any" : canEnter(l) ? "open" : "no");

  /** The lounge they picked, if any. One the filters hide stays picked, in the address, for when they're off again. */
  const picked = all.find((l) => l.id === toId) ?? null;
  const explicit = picked && visible(picked) ? picked : null;
  /** A change of place keeps the lounge you chose while you can still walk to it; from elsewhere it's back to the closest. */
  const moved = (zone?: string) => {
    setStep(null);
    if (!picked || !known || !nav || !zone) return;
    if (routeTo(nav, { kind: "zone", zone }, picked)?.reclearsSecurity ?? true) setToId("");
  };

  // Every lounge's way, measured on the map once it's here; our own estimates until then, or without one.
  const map = useAirportMap(code, nav);
  const { routes: measured, pending, first } = useMeasuredRoutes(map.data, nav, origin, all);
  const waiting = first && !nearestUnknown;
  const locating = useLocation(code, map.data, nav, miles, (s) => {
    setSpot(s);
    setFrom("");
    moved(s.zone);
  });

  // Closest first. Closed lounges are never ranked or picked for you (you can still choose one to see where it is).
  const openToday = all.filter((l) => !closed(l));
  // Equally near ones (several in a hall, their exact spots unknown) keep this order: Priority Pass lounges, which most
  // cards open, come after a card's or an airline's own.
  const inOrder = [...openToday].sort((a, b) => Number(a.network === "priority-pass") - Number(b.network === "priority-pass"));
  const ranked: Lounge[] =
    nav && origin
      ? measured
        ? rankMeasured(inOrder.flatMap((l) => measured.get(l.id) ?? [])).map((m) => m.lounge)
        : rankByDistance(nav, origin, inOrder).map((r) => r.lounge)
      : [];
  /** Those the filters leave: the list, and what's picked for you, go by them. */
  const near = ranked.filter(visible);
  const routeOf = (l: Lounge) => measured?.get(l.id)?.route ?? (nav && origin ? routeTo(nav, origin, l) : null);
  /** Without the ones across passport control, for other flights than the traveler's: those are theirs to pick. */
  const here = near.filter((l) => !routeOf(l)?.otherSide);
  const seen = nearestUnknown ? all.filter((l) => near.includes(l)) : near;
  const mine = seen.filter((l) => stateOf(l) !== "no");
  const rest = seen.filter((l) => stateOf(l) === "no");
  /** Ones the ranking leaves out: for other gates' passengers, or behind checkpoints you can't use from where you are. */
  const elsewhere = openToday.filter((l) => !ranked.includes(l) && visible(l));
  const forOthers = (l: Lounge) => routeOf(l)?.offLimits === "lounges";
  const shut = all.filter((l) => closed(l) && visible(l));

  const numbers = new Map([...mine, ...rest].map((l, i) => [l.id, i + 1]));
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
      n: nearestUnknown ? null : (numbers.get(l.id) ?? null),
      minutes: timed ? (m?.minutes ?? r?.minutes ?? null) : null,
      meters: timed ? (m?.meters ?? null) : null,
      approx,
      clears: r?.clears ?? null,
      offLimits,
      otherSide: r?.otherSide ?? null,
      steps: approx ? steps.map((s) => (s.kind === "arrive" ? { ...s, note: "Exact spot not known: follow the signs" } : s)) : steps,
      cards: Array.from(new Set((grants.get(l.id) ?? []).map((g) => shortCardName(g.card.name)))),
    };
  };

  // The automatic destination, when checking cards, is only ever a lounge they open: the nearest one the ranking
  // reaches (at Heathrow, in your own terminal), or with no directions here, the first one. None: no destination, and
  // the panel says why. Without cards to check, the nearest lounge (or the first open one). Where nothing is nearest yet
  // the map shows the whole airport until you say where you are or pick a lounge.
  const checked = checking && hydrated;
  const openSeen = open.filter(visible);
  const target =
    explicit ??
    (nav ? (nearestUnknown ? null : ((checked ? here.find(canEnter) : here[0]) ?? null)) : ((checked ? openSeen[0] : openToday.find(visible)) ?? null));
  /** The ones your cards open, when you can't use any of them from where you are (Heathrow's other terminals). */
  const outOfReach = nav && checked && !near.some(canEnter) ? elsewhere.filter(canEnter) : [];
  const route = nav && origin && target ? routeTo(nav, origin, target) : null;
  const selected = target ? wayOf(target) : null;
  const [stepOf, setStepOf] = useState(target?.id);
  if (stepOf !== target?.id) {
    setStepOf(target?.id);
    setStep(null);
  }
  /** All there is to go to, when it's all across passport control. */
  const across = nearestUnknown ? [] : near.filter((l) => !checked || canEnter(l)).map(wayOf);
  const acrossOnly = across.length > 0 && across.every((w) => w.otherSide);
  const geo = target ? (measured?.get(target.id)?.geo ?? null) : null;

  const wayGroups: WayGroup[] = [
    { title: null, ways: mine.map(wayOf).filter((w) => !w.otherSide) },
    { title: "Past passport control", ways: mine.map(wayOf).filter((w) => w.otherSide) },
    { title: "Not with your cards", ways: rest.map(wayOf) },
    // Toronto's are for passengers of other gates; Heathrow's are past checkpoints you can't use, some of them (Mexico
    // City, Paris) in the same terminal.
    { title: "Behind other security checkpoints", ways: elsewhere.filter((l) => !forOthers(l)).map(wayOf) },
    { title: "For flights from other gates", ways: elsewhere.filter(forOthers).map(wayOf) },
    { title: "Closed for now", ways: shut.map(wayOf) },
  ];
  const listed = wayGroups.flatMap((g) => g.ways);

  // A gate the map doesn't have: the walks are measured from close by, so say from where. (Once they're measured: the
  // map isn't ready to be asked before.)
  const startsAt = useMemo(
    () => (measured && map.data && nav && origin?.kind === "gate" && origin.gate && !origin.at ? (originGeometry(map.data, nav, origin)?.startAt ?? null) : null),
    [measured, map.data, nav, origin],
  );
  const note =
    origin?.kind !== "gate" || !origin.gate
      ? null
      : startsAt === "zone"
        ? `Gate ${origin.gate.label} isn't on the map yet, so the way starts in the middle of ${zoneName(origin.zone)}.`
        : startsAt === "near-gate"
          ? `Gate ${origin.gate.label} isn't on the map yet, so the way starts by the gates numbered next to it.`
          : null;

  const stage = useRef<HTMLElement>(null);
  const mapBox = useRef<HTMLDivElement>(null);
  const place = (value: string) => {
    locating.cancel();
    setSpot(null);
    setFrom(value);
    const next = nav && value ? resolvePlace(nav, value, all) : null;
    moved(next?.ok ? next.origin.zone : undefined);
  };
  const startAt = (s: Spot) => {
    locating.cancel();
    setSpot(s);
    setFrom(s.gate ? `@${s.zone}:${s.gate.label}` : `@${s.zone}`);
    moved(s.zone);
  };
  const pick = (l: Lounge) => {
    setToId(l.id);
    setStep(null);
    // From the lists further down, back up to the map.
    if (mapBox.current && mapBox.current.getBoundingClientRect().bottom < 200) stage.current?.scrollIntoView({ block: "start" });
  };
  /** A step picked in the list. On a phone the map it shows on is above, by now partly out of sight. */
  const showStep = (i: number | null) => {
    setStep(i);
    if (i !== null && mapBox.current && mapBox.current.getBoundingClientRect().top < 0) mapBox.current.scrollIntoView({ block: "nearest" });
  };

  const rows: MapRow[] = nav
    ? nav.zones.map((z, i) => {
        const nextZone = nav.zones[i + 1];
        const link = nextZone ? nav.links.find((l) => linkKey(l.a, l.b) === linkKey(z.id, nextZone.id)) : undefined;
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
  const cardsLine = checked && openToday.length > 0 && (
    <p className="text-[13px] leading-snug text-ink-2">
      Your cards open <strong className="text-navy">{open.length}</strong> of {all.length - closedHere.length} here.{" "}
      <a href="#check-access" className="link">
        Change cards
      </a>
    </p>
  );
  /** "Priority Pass lounge", or just "lounge". */
  const kind = `${network === "all" ? "" : `${loungeNetworks[network].short} `}lounge`;
  const onlyShut = closedHere.some((l) => inNetwork(l) && canEnter(l));
  /** Why there's no lounge to show the way to yet, or what the list is going by. */
  const notice = !nav ? null : !listed.length ? (
    <>
      {onlyShut ? `The ${kind} your cards open here is closed for now.` : `Your cards don't open any ${kind} here.`}{" "}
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
  ) : !openToday.some(visible) ? (
    `${shut.length === 1 ? `The ${kind} here is` : `The ${kind}s here are all`} closed for now. Pick ${shut.length === 1 ? "it" : "one"} to see where it is.`
  ) : outOfReach.length ? (
    `Your cards open lounges here, but only ${outOfReach.every(forOthers) ? "ones for flights from other gates" : "behind other security checkpoints, which you can't use from where you are"}. Pick any lounge to see where it is.`
  ) : !onlyShut && !near.length && elsewhere.length && origin?.zone ? (
    elsewhere.length === 1 ? (
      `The ${kind} here is in ${zoneForLounge(nav, elsewhere[0])?.name ?? elsewhere[0].terminal}, and you can't use it from ${zoneName(origin.zone)}. Pick it to see where it is.`
    ) : (
      `You can't use any of these lounges from ${zoneName(origin.zone)}. Pick one to see where it is.`
    )
  ) : checked && !openSeen.length ? (
    onlyShut ? (
      `The ${kind} your cards open here is closed for now. Pick any lounge to see where it is.`
    ) : openToday.filter(visible).length === 1 ? (
      `Your cards don't open the ${kind} here. Pick it to see the way.`
    ) : (
      `Your cards don't open any ${kind} here. Pick one to see the way.`
    )
  ) : acrossOnly ? (
    `The ${kind}${across.length > 1 ? "s" : ""} ${checked ? "your cards open " : ""}here ${across.length > 1 ? "are" : "is"} past passport control, for flights ${flightsOf(across[0].otherSide!)}. Pick ${across.length > 1 ? "one" : "it"} to see the way.`
  ) : nearestUnknown && !(explicit && all.length === 1) ? (
    <>
      {separate ? `${code}'s terminals aren't all connected after security` : `${code} has more than one ${checkpointWord(nav)}`}, so{" "}
      {openToday.length > 1 ? "the closest lounge" : "the way to the lounge"} depends on {!resolved?.ok ? "where you are" : separate ? "which security you go through" : "which one you go through"}.{" "}
      <strong className="font-semibold">
        {resolved?.ok ? "Pick yours above" : "Say where"}, and we&apos;ll {openToday.length > 1 ? "sort these" : "show it"}.
      </strong>
    </>
  ) : null;

  return (
    <div className="bg-canvas">
      {nav && resolved && (
        <section ref={stage} aria-labelledby="closest-title" className="scroll-mt-20 pt-4 lg:pt-6 lg:[@media(max-height:800px)]:pt-4">
          {/* Large screens: the box and the list beside the map. Phones: the box, the map, then the lounges to swipe through. */}
          <div className="mx-auto grid w-full max-w-[1440px] gap-3 lg:h-[clamp(520px,calc(100dvh-14.5rem),860px)] lg:grid-cols-[390px_minmax(0,1fr)] lg:grid-rows-[auto_minmax(0,1fr)] lg:gap-0 lg:px-8 lg:[@media(max-height:800px)]:h-[max(440px,calc(100dvh-12rem))]">
            <div className="relative z-20 min-w-0 px-4 lg:[grid-area:1/1/2/2] lg:rounded-tl-xl lg:border-t lg:border-l lg:border-line lg:bg-white lg:p-5 lg:pb-4">
              <PlacePicker nav={nav} airport={airport} lounges={all} value={from} label={label} note={note} result={spot ? { ok: true, origin: origin!, label: label! } : resolved} notYet={checkpoint?.checkpoint ? { past: clearedAt(checkpoint.checkpoint)!, value: `landside:${checkpoint.id}` } : null} onPick={place} locating={locating} />
            </div>
            <div ref={mapBox} className="h-[min(50svh,470px)] min-h-[330px] scroll-mt-20 px-4 lg:[grid-area:1/2/3/3] lg:h-auto lg:min-h-0 lg:px-0 lg:[&>div]:rounded-l-none">
              <LoungeMap
                map={map}
                nav={nav}
                ways={listed}
                selected={selected}
                geo={geo}
                pending={pending}
                origin={origin}
                here={spot?.source === "phone"}
                zones={route?.zones ?? []}
                miles={miles}
                step={step}
                onStep={setStep}
                onPick={pick}
                onStart={startAt}
                route={route}
                grants={openGrants}
                checking={checked}
                flat={flat}
                onFlat={() => setFlat(true)}
              />
            </div>
            <div className="min-w-0 lg:[grid-area:2/1/3/2] lg:flex lg:min-h-0 lg:flex-col lg:rounded-bl-xl lg:border-b lg:border-l lg:border-line lg:bg-white">
              <div className="flex items-end justify-between gap-3 px-4 pt-1 lg:border-t lg:border-line lg:px-5 lg:pt-4 lg:pb-3">
                <div className="min-w-0">
                  <h2 id="closest-title" className="text-base font-semibold text-navy">
                    {all.length === 1 ? `The lounge at ${code}` : nearestUnknown || !near.length ? `Lounges at ${code}` : known ? "Closest lounges" : "Closest lounges after security"}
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
                    className="h-8 max-w-[9.5rem] shrink-0 cursor-pointer rounded-md border border-line bg-white px-2 text-[13px] font-medium text-ink-2"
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
                <WayList airport={airport} groups={wayGroups} selected={selected} onPick={pick} step={step} onStep={flat ? undefined : showStep} pending={pending} waiting={waiting} miles={miles} />
                <p className="border-t border-line px-5 py-3 text-xs leading-relaxed text-ink-3">
                  Times are estimates{measured ? " at an easy walking pace" : ""}. Follow airport signs; connections can change during construction.{nav.note ? ` ${nav.note}` : ""}
                </p>
              </div>
              <div className="mt-2.5 lg:hidden">
                <WayStrip groups={wayGroups} selected={selected} onPick={pick} pending={pending} waiting={waiting} miles={miles} />
                {selected && !waiting && (
                  <div className="panel mx-4 mt-2 p-4">
                    <WayDetails airport={airport} way={selected} step={step} onStep={flat ? undefined : showStep} pending={pending} miles={miles} />
                    <p className="mt-3 border-t border-line pt-3 text-xs leading-relaxed text-ink-3">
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
          {checked && (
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
            checking={checked}
            visible={visible}
            route={mapRoute}
            onPick={pick}
            linkKey={linkKey}
          />

          <section aria-labelledby="lounge-list-title" className="space-y-4">
            <h2 id="lounge-list-title" className="text-lg font-semibold text-navy">
              Lounges at {code}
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
                        airport={airport}
                        access={grants.get(l.id) ?? []}
                        refused={checked ? refusedAt(l, access.selected) : []}
                        closed={closed(l)}
                        checking={checked}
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
