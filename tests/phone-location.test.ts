import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import { askPhone, handOver, onLeavingApp, takeHandedOver } from "@/frontend/features/lounges/phone-location";

const fix = { lat: 40.642, lon: -73.7795, accuracyMeters: 20 };
let page: EventTarget & { visibilityState: string };
let tab: EventTarget;

const show = (visibilityState: string) => {
  page.visibilityState = visibilityState;
  page.dispatchEvent(new Event("visibilitychange"));
};

beforeEach(() => {
  page = Object.assign(new EventTarget(), { visibilityState: "visible" });
  tab = new EventTarget();
  Object.assign(globalThis, { document: page, window: tab });
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
});

afterEach(() => {
  takeHandedOver("");
  mock.timers.reset();
  mock.restoreAll();
  Reflect.deleteProperty(globalThis, "document");
  Reflect.deleteProperty(globalThis, "window");
});

test("a handed-over spot is read once, by its own airport", () => {
  handOver("JFK", fix);
  assert.deepEqual(takeHandedOver("JFK"), fix);
  assert.equal(takeHandedOver("JFK"), null);
  handOver("JFK", fix);
  assert.equal(takeHandedOver("LGA"), null);
  assert.equal(takeHandedOver("JFK"), null);
});

test("a handed-over spot is gone after a minute, or once the app is hidden or closed", () => {
  handOver("JFK", fix);
  mock.timers.tick(60_000);
  assert.equal(takeHandedOver("JFK"), null);

  handOver("JFK", fix);
  show("hidden");
  show("visible");
  assert.equal(takeHandedOver("JFK"), null);

  handOver("JFK", fix);
  tab.dispatchEvent(new Event("pagehide"));
  assert.equal(takeHandedOver("JFK"), null);
});

test("leaving the app is noticed until you stop listening, and coming back isn't leaving", () => {
  const forget = mock.fn();
  const stop = onLeavingApp(forget);
  show("visible");
  assert.equal(forget.mock.callCount(), 0);
  show("hidden");
  assert.equal(forget.mock.callCount(), 1);
  stop();
  show("hidden");
  tab.dispatchEvent(new Event("pagehide"));
  assert.equal(forget.mock.callCount(), 1);
});

test("the phone is asked once for a fresh reading and never watched", () => {
  const getCurrentPosition = mock.fn((...args: unknown[]) => void args);
  const watchPosition = mock.fn();
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { geolocation: { getCurrentPosition, watchPosition } } });
  askPhone(() => {}, () => {});
  assert.equal(getCurrentPosition.mock.callCount(), 1);
  assert.equal(watchPosition.mock.callCount(), 0);
  assert.equal((getCurrentPosition.mock.calls[0].arguments[2] as PositionOptions).maximumAge, 0);
});
