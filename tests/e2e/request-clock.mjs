// Loaded before the web server of the e2e tests, and only there. A request with
// the header below is answered as if it were that instant; every other request
// keeps the real clock. Pages with dated data can then be tested on a fixed day.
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
  get: (target, key) => (key === "now" ? now : Reflect.get(target, key)),
});

const { emit } = http.Server.prototype;
http.Server.prototype.emit = function (event, ...args) {
  const asked =
    event === "request" ? RealDate.parse(args[0].headers[HEADER]) : Number.NaN;
  return Number.isNaN(asked)
    ? emit.call(this, event, ...args)
    : instant.run(asked, () => emit.call(this, event, ...args));
};
