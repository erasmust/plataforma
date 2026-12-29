// Loaded before the web server of the e2e tests, and only there. A request with
// the header below is answered as if it were that instant; every other request
// keeps the real clock. Pages with dated data can then be tested on a fixed day.
// Only `Date` stands still. Timers (setTimeout, setInterval) run on real time,
// and what they do for a fixed request still reads the fixed instant: do not
// use the header to test anything that waits.
//
// A future date closes the session: Better Auth compares its expiry, seven days
// after signing in, with this clock, and deletes the expired row, so the next
// request on the real clock is signed out too. To go further ahead, first move
// `expires_at` of that session in the test database. A past date keeps the
// session, but what the database dated by itself (a membership, for example) may
// not have started yet.
import { AsyncLocalStorage } from "node:async_hooks";
import http from "node:http";

const HEADER = "x-e2e-now";
const RealDate = Date;
const instant = new AsyncLocalStorage();
const now = () => instant.getStore() ?? RealDate.now();

globalThis.Date = new Proxy(RealDate, {
  construct: (target, args, caller) =>
    Reflect.construct(
      target,
      args.length ? args : [now()],
      caller === globalThis.Date ? target : caller,
    ),
  // Called without `new`, it gives the text of the moment.
  apply: (target) => new target(now()).toString(),
  get: (target, key) => (key === "now" ? now : Reflect.get(target, key)),
});
// `date.constructor` is the same `Date` that everyone else sees.
RealDate.prototype.constructor = globalThis.Date;

const { emit } = http.Server.prototype;
http.Server.prototype.emit = function (event, ...args) {
  const asked =
    event === "request" ? RealDate.parse(args[0].headers[HEADER]) : Number.NaN;
  return Number.isNaN(asked)
    ? emit.call(this, event, ...args)
    : instant.run(asked, () => emit.call(this, event, ...args));
};
