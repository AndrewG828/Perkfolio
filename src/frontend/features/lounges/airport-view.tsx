"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { ExternalLink } from "lucide-react";
import type { AirportNav } from "@/shared/data/airport-nav";
import type { Lounge, LoungeNetwork } from "@/shared/data/types";
import { loungeNetworks } from "@/shared/data/networks";
import { osmEmbedUrl, osmLink } from "@/shared/data/airport-geo";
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
import { rankMeasured } from "@/shared/lib/measured-route";
import { resolvePlace } from "@/shared/lib/place-search";
import {
  isConnected,
  linkKey,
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
import { WayDetails, WayList, WayStrip, type LoungeWay, type WayGroup, type WayState } from "./lounge-ways";
import { MapAppsPanel } from "./map-apps-panel";
import { PlacePicker } from "./place-picker";
import { TerminalMap, type MapRoute, type MapRow } from "./terminal-map";
import { useAirportMap, useMeasuredRoutes } from "./use-airport-map";
import { useLocation, type Spot } from "./use-location";

/**
 * One airport: say where you are and see the closest lounges, with the way to any of them on a 3D map; then which ones
 * your cards open, the concourse overview and the full list.
 */
export function AirportView({ code, nav, photo }: { code: string; nav: AirportNav | null; photo?: ReactNode }) {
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
  const visible = (l: Lounge) =>
    (network === "all" || networksFor(l).includes(network)) &&
    (!onlyMine || !checking || (!closed(l) && (grants.get(l.id)?.length ?? 0) > 0));
  const embed = osmEmbedUrl(code);
  const others = bigAirports.filter((a) => a.code !== code).slice(0, 12);

  // --- Where you are, and where to ---------------------------------------------------------------------------
  const params = useSearchParams();
  const [from, setFrom] = useState(() => params.get("from") ?? "");
  const [toId, setToId] = useState(() => params.get("to") ?? "");
  /** An exact spot, tapped on the map or from the phone. It stays here: the address bar only gets a tapped gate or zone. */
  const [spot, setSpot] = useState<Spot | null>(null);
  const [step, setStep] = useState<number | null>(null);
  useEffect(() => {
    // Keep the route in the URL (shareable) without a navigation.
    const sp = new URLSearchParams(window.location.search);
    if (from) sp.set("from", from);
    else sp.delete("from");
    if (toId) sp.set("to", toId);
    else sp.delete("to");
    const qs = sp.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`);
  }, [from, toId]);

  // Memoized on what was typed (the map redraws its route only when the origin or route really changes).
  const resolved = useMemo(() => (nav ? resolvePlace(nav, from, all) : null), [nav, from, all]);
  // Until the traveler says where they are, routes start at security so there's always a way to show.
  const origin = useMemo<Origin | null>(() => {
    if (!nav) return null;
    if (spot) return { kind: "gate", zone: spot.zone, gate: spot.gate ?? undefined, at: spot.at };
    return resolved?.ok ? resolved.origin : { kind: "landside" };
  }, [nav, resolved, spot]);
  const known = Boolean(spot || resolved?.ok);
  const zoneName = (id: string) => nav?.zones.find((z) => z.id === id)?.name ?? id;
  const label = spot
    ? `${spot.source === "phone" ? "Your location" : spot.gate ? `Gate ${spot.gate.label}` : "Your spot"} · ${zoneName(spot.zone)}`
    : resolved?.ok
      ? resolved.label
      : null;
  // Before you say where you are, at an airport with more than one checkpoint (or terminals that aren't connected after
  // security), each lounge is timed from its own checkpoint and they tie: the first one isn't "nearest".
  const nearestUnknown = Boolean(nav && origin?.kind === "landside" && !origin.zone && nearestNeedsOrigin(nav));
  const separate = Boolean(nav && terminalsSeparate(nav));
  const stateOf = (l: Lounge): WayState => (closed(l) ? "closed" : !checking || !hydrated ? "any" : (grants.get(l.id)?.length ?? 0) > 0 ? "open" : "no");

  /** The lounge they picked, if any. */
  const explicit = all.find((l) => l.id === toId) ?? null;
  /** A change of place keeps the lounge you chose while you can still walk to it; from elsewhere it's back to the closest. */
  const moved = (zone?: string) => {
    setStep(null);
    if (!explicit || !known || !nav || !zone) return;
    if (routeTo(nav, { kind: "zone", zone }, explicit)?.reclearsSecurity ?? true) setToId("");
  };

  // Every lounge's way, measured on the map once it's here; our own estimates until then, or without one.
  const map = useAirportMap(code, nav);
  const measured = useMeasuredRoutes(map.data, nav, origin, all);
  const pending = Boolean(map.data && !measured);
  const locating = useLocation(code, map.data, nav, miles, (s) => {
    setSpot(s);
    setFrom("");
    moved(s.zone);
  });

  // Closest first. Closed lounges are never ranked or picked for you (you can still choose one to see where it is).
  const openToday = all.filter((l) => !closed(l));
  const ranked: Lounge[] =
    nav && origin
      ? measured
        ? rankMeasured(openToday.flatMap((l) => measured.get(l.id) ?? [])).map((m) => m.lounge)
        : rankByDistance(nav, origin, openToday).map((r) => r.lounge)
      : [];
  const order = nearestUnknown ? all.filter((l) => ranked.includes(l)) : ranked;
  const seen = order.filter(visible);
  const mine = seen.filter((l) => stateOf(l) !== "no");
  const rest = seen.filter((l) => stateOf(l) === "no");
  /** Ones the ranking leaves out: in terminals you can't use from yours (Heathrow), or closed for now. */
  const elsewhere = openToday.filter((l) => !ranked.includes(l) && visible(l));
  const shut = all.filter((l) => closed(l) && visible(l));

  const numbers = new Map([...mine, ...rest].map((l, i) => [l.id, i + 1]));
  const wayOf = (l: Lounge): LoungeWay => {
    const m = measured?.get(l.id);
    const r = m?.route ?? (nav && origin ? routeTo(nav, origin, l) : null);
    const offLimits = r?.offLimits ?? null;
    const timed = (!nearestUnknown || l.id === toId) && !offLimits;
    return {
      lounge: l,
      state: stateOf(l),
      n: nearestUnknown ? null : (numbers.get(l.id) ?? null),
      minutes: timed ? (m?.minutes ?? r?.minutes ?? null) : null,
      meters: timed ? (m?.meters ?? null) : null,
      security: Boolean(r?.reclearsSecurity),
      offLimits,
      steps: offLimits ? [] : (m?.steps ?? r?.steps ?? []),
      cards: Array.from(new Set((grants.get(l.id) ?? []).map((g) => shortCardName(g.card.name)))),
    };
  };

  // The automatic destination, when checking cards, is only ever a lounge they open: the nearest one the ranking
  // reaches (at Heathrow, in your own terminal), or with no directions here, the first one. None: no destination, and
  // the panel says why. Without cards to check, the nearest lounge (or the first open one). Where nothing is nearest yet
  // the map shows the whole airport until you say where you are or pick a lounge.
  const canEnter = (l: Lounge) => (grants.get(l.id)?.length ?? 0) > 0;
  const target =
    explicit ??
    (nav ? (nearestUnknown ? null : ((checking && hydrated ? ranked.find(canEnter) : ranked[0]) ?? null)) : ((checking && hydrated ? open[0] : openToday[0]) ?? null));
  // Your cards open lounges here, but none you can use from your terminal (Heathrow: no airside connections).
  const ownTerminalOnly = Boolean(nav?.ownTerminalOnly && !(origin?.kind === "landside" && !origin.zone));
  const otherTerminalsOnly = checking && hydrated && ownTerminalOnly && open.length > 0 && !ranked.some(canEnter);
  const route = nav && origin && target ? routeTo(nav, origin, target) : null;
  const selected = target ? wayOf(target) : null;
  const geo = target ? (measured?.get(target.id)?.geo ?? null) : null;

  const wayGroups: WayGroup[] = [
    { title: null, ways: mine.map(wayOf) },
    { title: "Not with your cards", ways: rest.map(wayOf) },
    // Toronto's are for passengers of other gates, some in the same terminal; Heathrow's are in other terminals.
    { title: nav?.ownTerminalOnly === "lounges" ? "For flights from other gates" : "In other terminals", ways: elsewhere.map(wayOf) },
    { title: "Closed for now", ways: shut.map(wayOf) },
  ];
  const listed = wayGroups.flatMap((g) => g.ways);

  const stage = useRef<HTMLElement>(null);
  const place = (value: string) => {
    setSpot(null);
    setFrom(value);
    const next = nav && value ? resolvePlace(nav, value, all) : null;
    moved(next?.ok ? next.origin.zone : undefined);
  };
  const startAt = (s: Spot) => {
    setSpot(s);
    setFrom(s.gate ? `@${s.zone}:${s.gate.label}` : `@${s.zone}`);
    moved(s.zone);
  };
  const pick = (l: Lounge) => {
    setToId(l.id);
    setStep(null);
    // From the lists further down, back up to the map.
    if (stage.current && stage.current.getBoundingClientRect().bottom < 200) stage.current.scrollIntoView({ behavior: "smooth", block: "start" });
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
  const cardsLine = checking && hydrated && (
    <p className="text-[13px] leading-snug text-ink-2">
      Your cards open <strong className="text-navy">{open.length}</strong> of {all.length - closedHere.length} here.{" "}
      <a href="#check-access" className="link">
        Change cards
      </a>
    </p>
  );
  /** Why there's no lounge to show the way to yet, or what the list is going by. */
  const notice = !nav ? null : !openToday.length ? (
    `${all.length === 1 ? "The lounge here is" : "The lounges here are all"} closed for now. Pick ${all.length === 1 ? "it" : "one"} to see where it is.`
  ) : otherTerminalsOnly ? (
    "Your cards open lounges here only in other terminals, and you can't reach those from yours after security. Pick any lounge to see where it is."
  ) : checking && hydrated && !open.length ? (
    closedHere.some(canEnter) ? (
      "The lounge your cards open here is closed for now. Pick any lounge to see where it is."
    ) : (
      "None of your cards gets you into a lounge here. Pick any lounge to see the way."
    )
  ) : ownTerminalOnly && !ranked.length && origin && origin.zone ? (
    all.length === 1 ? (
      `The lounge here is in ${all[0].terminal}, and you can't use it from ${zoneName(origin.zone)}. Pick it to see where it is.`
    ) : (
      `You can't use any of these lounges from ${zoneName(origin.zone)}. Pick one to see where it is.`
    )
  ) : nearestUnknown && !(explicit && all.length === 1) ? (
    <>
      {separate ? `${code}'s terminals aren't all connected after security` : `${code} has more than one security checkpoint`}, so{" "}
      {openToday.length > 1 ? "the closest lounge" : "the way to the lounge"} depends on where you are.{" "}
      <strong className="font-semibold">{openToday.length > 1 ? "Say where, and we'll sort these." : "Say where, and we'll show it."}</strong>
    </>
  ) : null;

  return (
    <div className="bg-canvas">
      {nav && resolved && (
        <section ref={stage} aria-labelledby="closest-title" className="scroll-mt-20 pt-4 lg:pt-6 lg:[@media(max-height:800px)]:pt-4">
          {/* Large screens: the box and the list beside the map. Phones: the box, the map, then the lounges to swipe through. */}
          <div className="mx-auto grid w-full max-w-[1440px] gap-3 lg:h-[clamp(520px,calc(100dvh-14.5rem),860px)] lg:grid-cols-[390px_minmax(0,1fr)] lg:grid-rows-[auto_minmax(0,1fr)] lg:gap-0 lg:px-8 lg:[@media(max-height:800px)]:h-[max(440px,calc(100dvh-12rem))]">
            <div className="relative z-20 min-w-0 px-4 lg:[grid-area:1/1/2/2] lg:rounded-tl-xl lg:border-t lg:border-l lg:border-line lg:bg-white lg:p-5 lg:pb-4">
              <PlacePicker nav={nav} airport={airport} lounges={all} value={from} label={label} result={spot ? { ok: true, origin: origin!, label: label! } : resolved} onPick={place} locating={locating} />
            </div>
            <div className="h-[min(50svh,470px)] min-h-[330px] px-4 lg:[grid-area:1/2/3/3] lg:h-auto lg:min-h-0 lg:px-0 lg:[&>div]:rounded-l-none">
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
                checking={checking && hydrated}
              />
            </div>
            <div className="min-w-0 lg:[grid-area:2/1/3/2] lg:flex lg:min-h-0 lg:flex-col lg:rounded-bl-xl lg:border-b lg:border-l lg:border-line lg:bg-white">
              <div className="flex items-end justify-between gap-3 px-4 pt-1 lg:border-t lg:border-line lg:px-5 lg:pt-4 lg:pb-3">
                <div className="min-w-0">
                  <h2 id="closest-title" className="text-base font-semibold text-navy">
                    {all.length === 1 ? `The lounge at ${code}` : nearestUnknown || !ranked.length ? `Lounges at ${code}` : known ? "Closest lounges" : "Closest lounges after security"}
                  </h2>
                  {cardsLine}
                  {noCards && (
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
                <WayList airport={airport} groups={wayGroups} selected={selected} onPick={pick} step={step} onStep={setStep} pending={pending} miles={miles} />
                <p className="border-t border-line px-5 py-3 text-xs leading-relaxed text-ink-3">
                  Times are estimates{measured ? " at an easy walking pace" : ""}. Follow airport signs; connections can change during construction.{nav.note ? ` ${nav.note}` : ""}
                </p>
              </div>
              <div className="mt-2.5 lg:hidden">
                <WayStrip groups={wayGroups} selected={selected} onPick={pick} pending={pending} miles={miles} />
                {selected && (
                  <div className="panel mx-4 mt-2 p-4">
                    <WayDetails airport={airport} way={selected} step={step} onStep={setStep} pending={pending} miles={miles} />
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
          {checking && hydrated && (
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
            checking={checking && hydrated}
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
                        refused={checking && hydrated ? refusedAt(l, access.selected) : []}
                        closed={closed(l)}
                        checking={checking && hydrated}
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

          {embed && !nav && (
            <section className="panel overflow-hidden" aria-labelledby="airport-map-title">
              <div className="flex items-center justify-between gap-3 p-5 pb-3">
                <h2 id="airport-map-title" className="text-lg font-semibold text-navy">
                  {airport.name}
                </h2>
                <a href={osmLink(code)!} target="_blank" rel="noopener noreferrer" className="inline-flex shrink-0 items-center gap-1 text-sm font-medium text-brand hover:underline">
                  Larger map <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>
              <iframe
                title={`Map of ${airport.name}`}
                src={embed}
                className="h-[360px] w-full border-t border-line"
                loading="lazy"
                referrerPolicy="strict-origin-when-cross-origin"
                sandbox="allow-scripts allow-same-origin allow-popups"
              />
              <p className="px-5 py-2 text-xs text-ink-3">
                Map data ©{" "}
                <a className="underline" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">
                  OpenStreetMap contributors
                </a>
              </p>
            </section>
          )}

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
