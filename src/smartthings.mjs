import { setTimeout as sleep } from "node:timers/promises";
import { SpeakerError } from "./errors.mjs";

const API = "https://api.smartthings.com/v1";
const ATTEMPTS = 3;
const LONGEST_WAIT_MS = 5_000;
const MAX_PAGES = 50;

export const TOKEN_HELP =
  `Run "npm run signin" in the server's folder to sign in once; that login renews itself. Or create a token, which lasts 24 hours, at https://account.smartthings.com/tokens and save it as the only line in token.txt (or the file named by SMARTTHINGS_TOKEN_FILE). No restart is needed. If the token is in the MCP app's settings instead, change it there and restart the app.`;

const capabilitiesOf = (device) =>
  (device.components?.find((c) => c.id === "main")?.capabilities ?? []).map((c) => c.id);

const nameOf = (device) => device.label || device.name || device.deviceId;

/** What SmartThings says went wrong, without the surrounding JSON. */
async function reasonIn(res) {
  const body = await res.text().catch(() => "");
  try {
    const { error } = JSON.parse(body);
    return [error?.message, ...(error?.details ?? []).map((d) => d.message)].filter(Boolean).join(" ").slice(0, 300);
  } catch {
    return body.slice(0, 300);
  }
}

export class SmartThings {
  /** getToken is called for every request, so a renewed token works at once. */
  constructor({ getToken, fetch = globalThis.fetch, retryMs = 500 }) {
    this.getToken = getToken;
    this.fetch = fetch;
    this.retryMs = retryMs;
    this.lastCommand = Promise.resolve();
  }

  /**
   * Tries again after a brief failure. `repeatable: false` is for requests that must not run twice:
   * those are sent again only when SmartThings says it didn't run them (429).
   */
  async request(path, { method = "GET", body, repeatable = true } = {}) {
    for (let attempt = 1; ; attempt++) {
      const { data, res } = await this.#once(path, method, body);
      if (data) return data;
      const wait = waitAsked(res) || this.retryMs * 2 ** (attempt - 1);
      if (attempt === ATTEMPTS || wait > LONGEST_WAIT_MS || !worthRepeating(res, repeatable)) throw await explain(res);
      await sleep(wait);
    }
  }

  /** One try. Gives the data, or the failed answer, or neither if nothing came back. */
  async #once(path, method, body) {
    const token = await this.getToken();
    if (!token) throw new SpeakerError(`No SmartThings token found. ${TOKEN_HELP}`);
    let res;
    try {
      res = await this.fetch(API + path, {
        method,
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json" },
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(10_000),
      });
      return res.ok ? { data: await res.json() } : { res };
    } catch {
      return { res };
    }
  }

  async audioDevices() {
    const devices = [];
    const seen = new Set();
    let path = "/devices";
    while (path && !seen.has(path) && seen.size < MAX_PAGES) {
      seen.add(path);
      const page = await this.request(path);
      devices.push(...(page.items ?? []));
      // Follow paging only inside the SmartThings API, so the token never goes elsewhere.
      const next = page._links?.next?.href;
      path = next?.startsWith(`${API}/`) ? next.slice(API.length) : null;
    }
    return devices
      .map((d) => ({ id: d.deviceId, name: nameOf(d), capabilities: capabilitiesOf(d) }))
      .filter((d) => d.capabilities.includes("audioVolume"));
  }

  async status(id) {
    const s = await this.request(`/devices/${encodeURIComponent(id)}/status`);
    return s.components?.main ?? {};
  }

  /** ONLINE, OFFLINE or another word from SmartThings. */
  async health(id) {
    return (await this.request(`/devices/${encodeURIComponent(id)}/health`)).state;
  }

  /** One at a time, in the order asked, so an older value can never overtake a newer one. */
  command(id, capability, command, args = [], { repeatable = true } = {}) {
    const run = async () => {
      const res = await this.request(`/devices/${encodeURIComponent(id)}/commands`, {
        method: "POST",
        body: { commands: [{ component: "main", capability, command, arguments: args }] },
        repeatable,
      });
      const outcome = res.results?.[0]?.status;
      if (outcome === "FAILED") throw new SpeakerError(`The speaker didn't accept "${command}".`);
      return outcome;
    };
    const job = this.lastCommand.then(run);
    this.lastCommand = job.catch(() => {});
    return job;
  }
}

/** A limited request didn't run. After no answer, an unreadable one or a server error, it may have. */
function worthRepeating(res, repeatable) {
  if (res?.status === 429) return true;
  return repeatable && (!res || res.ok || res.status >= 500);
}

/** How long a 429 answer asks to wait, in milliseconds. */
function waitAsked(res) {
  if (res?.status !== 429) return 0;
  const seconds = Number(res.headers.get("retry-after"));
  if (seconds > 0) return seconds * 1000;
  // Documented as seconds, but milliseconds have been seen. The limits are per minute, so more than 60 isn't seconds.
  const reset = Number(res.headers.get("x-ratelimit-reset"));
  return reset > 60 ? reset : reset * 1000;
}

async function explain(res) {
  if (!res) return new SpeakerError("Couldn't reach SmartThings. Check the internet connection and try again.");
  const { status } = res;
  if (res.ok) return new SpeakerError("SmartThings sent an answer that couldn't be read. Try again.", { status });
  if (status === 401) return new SpeakerError(`SmartThings rejected the token. It has probably expired. ${TOKEN_HELP}`, { status });
  if (status === 429) {
    const seconds = Math.ceil(waitAsked(res) / 1000);
    const when = seconds ? `Try again in ${seconds} seconds.` : "Wait a minute and try again.";
    return new SpeakerError(`SmartThings is limiting requests. ${when}`, { status });
  }
  const what = status === 403
    ? "The token isn't allowed to do this. Create one that can list, see and control devices."
    : `SmartThings returned an error (${status}).`;
  return new SpeakerError(`${what} ${await reasonIn(res)}`.trim(), { status });
}
