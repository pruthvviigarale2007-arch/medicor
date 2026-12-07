interface AssetBinding {
  fetch(request: Request): Promise<Response>;
}

interface Env {
  ASSETS: AssetBinding;
  API_ORIGIN?: string;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/uploads/")) {
      const apiOrigin = (env.API_ORIGIN || "").trim().replace(/\/+$/, "");
      if (!apiOrigin) {
        return Response.json(
          { error: "API_ORIGIN is not configured on the Cloudflare Worker." },
          { status: 503 }
        );
      }

      const targetUrl = new URL(`${url.pathname}${url.search}`, apiOrigin);
      const headers = new Headers(request.headers);
      headers.set("Host", targetUrl.host);
      headers.set("X-Forwarded-Host", url.host);
      headers.set("X-Forwarded-Proto", url.protocol.replace(":", ""));

      try {
        const upstreamResponse = await fetch(targetUrl.toString(), {
          method: request.method,
          headers,
          body: request.method === "GET" || request.method === "HEAD" ? undefined : request.body,
          redirect: "manual",
        });

        const responseHeaders = new Headers(upstreamResponse.headers);
        return new Response(upstreamResponse.body, {
          status: upstreamResponse.status,
          statusText: upstreamResponse.statusText,
          headers: responseHeaders,
        });
      } catch {
        return Response.json(
          {
            error:
              "Backend server tunnel is offline or unreachable. Ensure the local server and cloudflared tunnel are running.",
          },
          { status: 502 }
        );
      }
    }

    return env.ASSETS.fetch(request);
  },
};
