import net from "node:net";

/** What reaches the application from PostgreSQL. */
type Link = "open" | "silent" | "cut" | "never ready";

/** The last message of every answer: "ready", in a transaction or not. */
function endsReady(data: Buffer): boolean {
  return data.length >= 6 && data.readUInt32BE(data.length - 5) === 5
    ? data[data.length - 6] === "Z".charCodeAt(0)
    : false;
}

/** A TCP intermediary in front of the real PostgreSQL that can fail. */
export async function startUnreliableDatabase(databaseUrl: string) {
  const target = new URL(databaseUrl);
  const sockets = new Set<net.Socket>();
  let link: Link = "open";
  /** Fails when the application sends a statement with this text. */
  let trigger: { text: string; becomes: Link } | undefined;

  const server = net.createServer((client) => {
    const upstream = net.connect(
      Number(target.port || 5432),
      target.hostname.replace(/^\[|\]$/g, ""),
    );
    for (const [socket, other] of [
      [client, upstream],
      [upstream, client],
    ] as const) {
      sockets.add(socket);
      socket.on("error", () => {});
      socket.on("close", () => {
        sockets.delete(socket);
        other.destroy();
      });
    }
    client.on("data", (data) => {
      if (trigger && data.includes(trigger.text)) {
        link = trigger.becomes;
        trigger = undefined;
      }
      if (link === "cut") client.destroy();
      else upstream.write(data);
    });
    upstream.on("data", (data) => {
      if (link === "open") client.write(data);
      if (link === "never ready")
        client.write(endsReady(data) ? data.subarray(0, -6) : data);
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));

  const url = new URL(databaseUrl);
  url.hostname = "127.0.0.1";
  url.port = String((server.address() as net.AddressInfo).port);
  return {
    url: url.toString(),
    set(next: Link) {
      link = next;
    },
    when(text: string, becomes: Link) {
      trigger = { text, becomes };
    },
    async stop() {
      for (const socket of sockets) socket.destroy();
      await new Promise((done) => server.close(done));
    },
  };
}
