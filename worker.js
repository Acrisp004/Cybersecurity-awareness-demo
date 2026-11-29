
const COOKIE_NAME = "__Host-classroom_invite";
const LINK_LIFETIME_SECONDS = 3600;

function denyAccess() {
  return new Response("Invitation required, invalid, or expired.", {
    status: 403,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

async function hashToken(token) {
  const digest = await crypto.subtle.digest(
    "SHA-256", new TextEncoder().encode(token)
  );
  return Array.from(new Uint8Array(digest))
    .map(byte => byte.toString(16).padStart(2, "0"))
    .join("");
}

function generateToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

async function checkInvitation(env, token) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token || "")) return null;

  const hash = await hashToken(token);
  const record = await env.CYBER_AWARENESS_INVITES.get(
    `invite:${hash}`, { type: "json" }
  );

  if (!record || record.revoked === true) return null;
  if (!Number.isFinite(record.expiresAt)) return null;
  if (Date.now() >= record.expiresAt) return null;
  return record;
}

function readCookie(request) {
  const cookies = request.headers.get("Cookie") || "";
  for (const item of cookies.split(";")) {
    const [name, ...value] = item.trim().split("=");
    if (name === COOKIE_NAME) return value.join("=");
  }
  return null;
}

async function isAuthorizedPresenter(idToken) {
  if (!idToken || idToken.length > 10000) {
    return false;
  }

  try {
    const response = await fetch(
      "https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=AIzaSyARFsdjF6VrcQkaR8trPahgbaQOkjqj_Oo",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ idToken })
      }
    );

    if (!response.ok) return false;

    const data = await response.json();
    const presenter = data.users?.[0];

    return (
      presenter?.localId ===
        "uf3pslQ1hOTtsU7m2ezX0OQSPg53" &&
      presenter.disabled !== true
    );
  } catch {
    return false;
  }
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    
    // Revoke an invitation. Only the authorized presenter can do this.
    if (url.pathname === "/api/admin/invitations/revoke") {
      if (request.method !== "POST") {
        return new Response("Method not allowed", {
          status: 405,
          headers: {
            "Allow": "POST",
            "Cache-Control": "no-store"
          }
        });
      }

      const authorization =
        request.headers.get("Authorization") || "";

      const idToken = authorization.startsWith("Bearer ")
        ? authorization.slice(7)
        : "";

      if (!(await isAuthorizedPresenter(idToken))) {
        return new Response("Not authorized", {
          status: 401,
          headers: { "Cache-Control": "no-store" }
        });
      }

      let body;
      try {
        body = await request.json();
      } catch {
        return new Response("Invalid request", {
          status: 400
        });
      }

      
      // Accept either an invitation token or a stored invitation ID.
      let hash;

      if (
        typeof body?.token === "string" &&
        /^[A-Za-z0-9_-]{43}$/.test(body.token)
      ) {
        hash = await hashToken(body.token);
      } else if (
        typeof body?.id === "string" &&
        /^[a-f0-9]{64}$/.test(body.id)
      ) {
        hash = body.id;
      } else {
        return new Response("Invalid invitation", {
          status: 400,
          headers: { "Cache-Control": "no-store" }
        });
      }

      const key = `invite:${hash}`;

      const invitation = await env.CYBER_AWARENESS_INVITES.get(
        key,
        { type: "json" }
      );

      if (
        !invitation ||
        !Number.isFinite(invitation.expiresAt) ||
        Date.now() >= invitation.expiresAt
      ) {
        return new Response("Invitation not found or expired", {
          status: 404
        });
      }

      await env.CYBER_AWARENESS_INVITES.delete(key);

      return Response.json(
        { revoked: true },
        { headers: { "Cache-Control": "no-store" } }
      );
    }
    
    
    // List and create invitations for the authorized presenter.
    if (url.pathname === "/api/admin/invitations") {
      if (
        request.method !== "GET" &&
        request.method !== "POST"
      ) {
        return new Response("Method not allowed", {
          status: 405,
          headers: {
            "Allow": "GET, POST",
            "Cache-Control": "no-store"
          }
        });
      }

      const authorization =
        request.headers.get("Authorization") || "";

      const idToken = authorization.startsWith("Bearer ")
        ? authorization.slice(7)
        : "";

      if (!(await isAuthorizedPresenter(idToken))) {
        return new Response("Not authorized", {
          status: 401,
          headers: { "Cache-Control": "no-store" }
        });
      }

      // GET: List all unexpired invitations.
      if (request.method === "GET") {
        const invitations = [];
        let cursor;

        do {
          const page = await env.CYBER_AWARENESS_INVITES.list({
            prefix: "invite:",
            limit: 1000,
            ...(cursor ? { cursor } : {})
          });

          for (const item of page.keys) {
            const expiresAt =
              Number(item.metadata?.expiresAt) ||
              Number(item.expiration) * 1000;

            if (
              !Number.isFinite(expiresAt) ||
              expiresAt <= Date.now()
            ) {
              continue;
            }

            const token = item.metadata?.token;

            invitations.push({
              id: item.name.slice("invite:".length),

              url:
                typeof token === "string" &&
                /^[A-Za-z0-9_-]{43}$/.test(token)
                  ? new URL(
                      `/invite/${token}`,
                      url.origin
                    ).toString()
                  : null,

              createdAt:
                Number.isFinite(item.metadata?.createdAt)
                  ? new Date(
                      item.metadata.createdAt
                    ).toISOString()
                  : null,

              expiresAt:
                new Date(expiresAt).toISOString()
            });
          }

          if (page.list_complete) break;
          cursor = page.cursor;
        } while (cursor);

        invitations.sort(
          (a, b) =>
            Date.parse(b.expiresAt) -
            Date.parse(a.expiresAt)
        );

        return Response.json(
          { invitations },
          {
            headers: {
              "Cache-Control": "no-store",
              "Referrer-Policy": "no-referrer"
            }
          }
        );
      }

      // POST: Generate a new invitation.
      const token = generateToken();
      const createdAt = Date.now();
      const expiresAt =
        createdAt + LINK_LIFETIME_SECONDS * 1000;
      const hash = await hashToken(token);

      await env.CYBER_AWARENESS_INVITES.put(
        `invite:${hash}`,
        JSON.stringify({
          createdAt,
          expiresAt,
          revoked: false
        }),
        {
          expirationTtl: LINK_LIFETIME_SECONDS,
          metadata: {
            token,
            createdAt,
            expiresAt
          }
        }
      );

      return Response.json(
        {
          url: new URL(
            `/invite/${token}`,
            url.origin
          ).toString(),
          expiresAt: new Date(expiresAt).toISOString()
        },
        {
          headers: {
            "Cache-Control": "no-store",
            "Referrer-Policy": "no-referrer"
          }
        }
      );
    }

    // Verify the student invitation.
    if (url.pathname.startsWith("/invite/")) {
      const token = url.pathname.slice("/invite/".length);
      const invitation = await checkInvitation(env, token);

      if (!invitation) return denyAccess();

      const remaining = Math.max(1, Math.min(
        LINK_LIFETIME_SECONDS,
        Math.floor((invitation.expiresAt - Date.now()) / 1000)
      ));

      return new Response(null, {
        status: 302,
        headers: {
          "Location": "/?classroom=live-practice",
          "Set-Cookie":
            `${COOKIE_NAME}=${token}; Path=/; ` +
            `HttpOnly; Secure; SameSite=Lax; Max-Age=${remaining}`,
          "Cache-Control": "no-store",
          "Referrer-Policy": "no-referrer"
        }
      });
    }

    // Allow the presenter login page and its required files.
    // Firebase rules protect presenter data.
    const presenterFiles = new Set([
      "/checkout-dashboard",
      "/checkout-dashboard.html",
      "/firebase-live-dashboard.js",
      "/firebase-config.js"
    ]);

    if (
      request.method === "GET" &&
      presenterFiles.has(url.pathname)
    ) {
    const assetPath =
      url.pathname === "/checkout-dashboard.html"
        ? "/checkout-dashboard"
        : url.pathname;

      const assetUrl = new URL(assetPath, url.origin);

      const response = await env.ASSETS.fetch(
        new Request(assetUrl, request)
      );

      const headers = new Headers(response.headers);
      headers.set("Cache-Control", "private, no-store");
      headers.set("X-Content-Type-Options", "nosniff");

      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers
      });
    }
    
    // Protect website files from unauthorized visitors.
    const invitation = await checkInvitation(env, readCookie(request));
    if (!invitation) return denyAccess();

    const response = await env.ASSETS.fetch(request);
    const headers = new Headers(response.headers);

    headers.set("Cache-Control", "private, no-store");
    headers.set("Referrer-Policy", "no-referrer");

    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers
    });
  }
};
