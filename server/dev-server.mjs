import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { dirname } from "node:path";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const webRoot = join(root, "web");
const port = Number(process.env.PORT ?? 4173);

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".ts": "text/plain; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".wasm": "application/wasm",
};

function syntheticTickFactory() {
  let timestampNs = 1_710_000_000_000_000;
  let price = 100;
  let spread = 0.02;
  return () => {
    const previousPrice = price;
    price = Math.max(1, price + (Math.random() - 0.5) * 0.9);
    spread = Math.max(0.005, 0.012 + Math.abs(Math.random() - 0.5) * 0.03);
    timestampNs += 25_000_000;
    const bidPrice = price - spread;
    const askPrice = price + spread;
    return {
      timestampNs,
      price,
      size: 10 + Math.random() * 390,
      bidPrice,
      askPrice,
      side: price >= previousPrice ? 1 : -1,
    };
  };
}

const nextTick = syntheticTickFactory();

function writeJson(res, status, payload) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
  });
  res.end(JSON.stringify(payload));
}

function serveStatic(req, res) {
  const urlPath = req.url === "/" ? "/index.html" : req.url;
  const normalized = normalize(urlPath).replace(/^(\.\.[/\\])+/, "").replace(/^[/\\]+/, "");
  const filePath = join(webRoot, normalized);

  if (!filePath.startsWith(webRoot) || !existsSync(filePath) || statSync(filePath).isDirectory()) {
    writeJson(res, 404, { error: "Not found" });
    return;
  }

  res.writeHead(200, {
    "Content-Type": mimeTypes[extname(filePath)] ?? "application/octet-stream",
  });
  createReadStream(filePath).pipe(res);
}

const server = createServer((req, res) => {
  if (!req.url) {
    writeJson(res, 400, { error: "Bad request" });
    return;
  }

  if (req.url === "/api/health") {
    writeJson(res, 200, { ok: true, mode: "synthetic-sse", feed: "quote-aware" });
    return;
  }

  if (req.url === "/api/ticks") {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "Access-Control-Allow-Origin": "*",
    });

    const interval = setInterval(() => {
      res.write(`event: tick\n`);
      res.write(`data: ${JSON.stringify(nextTick())}\n\n`);
    }, 40);

    req.on("close", () => {
      clearInterval(interval);
    });
    return;
  }

  serveStatic(req, res);
});

server.on("error", (error) => {
  console.error(`dev server failed to bind on 127.0.0.1:${port}`);
  console.error(error);
  process.exit(1);
});

server.listen(port, "127.0.0.1", () => {
  console.log(`dev server listening on http://127.0.0.1:${port}`);
});
