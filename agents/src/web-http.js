const route = /^(?:\/(?:health|campaigns|view-context|relay|scout\/stats|appeals|case|city(?:\/evolution|\/replay)?|mayor\/cases|appeal(?:\/ruling)?|review(?:\/decision)?)|\/(?:quote|scout)\/0x[0-9a-fA-F]{40})$/;

export function courierPath(path) {
  return route.test(path);
}

// The existing handler takes a minimal Node HTTP interface. Keep request bodies streamed
// so its existing small JSON body limit applies; do not buffer an unbounded body first.
export async function callCourier(handler, request, ip) {
  const url = new URL(request.url);
  let status, headers, output;
  await handler({
    method: request.method,
    url: url.pathname + url.search,
    socket: { remoteAddress: ip },
    async *[Symbol.asyncIterator]() {
      if (!request.body) return;
      const decoder = new TextDecoder();
      for await (const chunk of request.body) yield decoder.decode(chunk, { stream: true });
      yield decoder.decode();
    },
  }, {
    writeHead(code, values) { status = code; headers = new Headers(values); },
    end(body) { output = body; },
  });
  headers.set("cache-control", "no-store");
  if (status >= 500 && status !== 503) output = JSON.stringify({ error: "Courier request failed" });
  return new Response(status === 204 ? null : output, { status, headers });
}
