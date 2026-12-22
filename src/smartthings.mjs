const API = "https://api.smartthings.com/v1";

export const TOKEN_HELP =
  "Create a new token at https://account.smartthings.com/tokens and save it as the only line in token.txt. Tokens last 24 hours. No restart is needed.";

/** An error whose message is safe and useful to show to the person. */
export class SpeakerError extends Error {}

const capabilitiesOf = (device) =>
  (device.components?.find((c) => c.id === "main")?.capabilities ?? []).map((c) => c.id);

const nameOf = (device) => device.label || device.name || device.deviceId;

export class SmartThings {
  /** getToken is called for every request, so a renewed token works at once. */
  constructor({ getToken, fetch = globalThis.fetch }) {
    this.getToken = getToken;
    this.fetch = fetch;
  }

  async request(path, { method = "GET", body } = {}) {
    const token = await this.getToken();
    if (!token) throw new SpeakerError(`No SmartThings token found. ${TOKEN_HELP}`);

    let res;
    try {
      res = await this.fetch(API + path, {
        method,
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new SpeakerError("Couldn't reach SmartThings. Check the internet connection and try again.");
    }
    if (res.ok) return res.json();

    if (res.status === 401) throw new SpeakerError(`SmartThings rejected the token. It has probably expired. ${TOKEN_HELP}`);
    if (res.status === 403) throw new SpeakerError("The token isn't allowed to do this. Create one that can list, see and control devices.");
    if (res.status === 429) throw new SpeakerError("SmartThings is limiting requests. Wait a minute and try again.");
    const detail = (await res.text().catch(() => "")).slice(0, 300);
    throw new SpeakerError(`SmartThings returned an error (${res.status}). ${detail}`.trim());
  }

  async audioDevices() {
    const devices = [];
    let path = "/devices";
    while (path) {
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

  async command(id, capability, command, args = []) {
    const res = await this.request(`/devices/${encodeURIComponent(id)}/commands`, {
      method: "POST",
      body: { commands: [{ component: "main", capability, command, arguments: args }] },
    });
    const outcome = res.results?.[0]?.status;
    if (outcome === "FAILED") throw new SpeakerError(`The speaker didn't accept "${command}".`);
    return outcome;
  }
}
