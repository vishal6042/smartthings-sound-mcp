import { setTimeout as sleep } from "node:timers/promises";
import { SpeakerError } from "./errors.mjs";

const REMEMBER_MS = 10 * 60_000;
const ACCOUNT_CHANGED = [401, 403, 404];

/** The one speaker this server may control. */
export class Speaker {
  constructor({ api, name, settleMs }) {
    this.api = api;
    this.name = name;
    this.settleMs = settleMs;
  }

  devices() {
    return this.api.audioDevices();
  }

  /** The speaker, if it offers the capability. */
  async find(capability) {
    const found = await this.#remembered();
    if (capability && !found.capabilities.includes(capability)) {
      throw new SpeakerError(`"${found.name}" doesn't offer ${capability} in SmartThings, so this can't be done. It offers: ${found.capabilities.join(", ")}.`);
    }
    return found;
  }

  status({ id }) {
    return this.#ask(() => this.api.status(id));
  }

  /** online or offline, or nothing if SmartThings doesn't say. */
  async connection({ id }) {
    const state = await this.api.health(id).catch(() => undefined);
    return state?.toLowerCase();
  }

  send({ id }, capability, command, args, options) {
    return this.#ask(() => this.api.command(id, capability, command, args, options));
  }

  /** Reads back until the value is the wanted one. Only twice, because status reads are limited too. */
  async readBack({ id }, valueIn, wanted) {
    let now;
    for (const wait of [this.settleMs, this.settleMs * 2]) {
      await sleep(wait);
      try {
        now = valueIn(await this.api.status(id));
      } catch { /* the command was sent; only the check failed */ }
      if (now === wanted) break;
    }
    return now;
  }

  /** Remembered for a while, because SmartThings allows only a few device lists a minute. */
  async #remembered() {
    if (!this.found || Date.now() - this.foundAt >= REMEMBER_MS) {
      this.found = choose(await this.devices(), this.name);
      this.foundAt = Date.now();
    }
    return this.found;
  }

  /** If the speaker was removed or the account changed, the next call looks for it again. */
  async #ask(request) {
    try {
      return await request();
    } catch (e) {
      if (ACCOUNT_CHANGED.includes(e.status)) this.found = undefined;
      throw e;
    }
  }
}

function choose(devices, name) {
  const wanted = name.toLowerCase();
  const matches = devices.filter((d) => d.name.toLowerCase().includes(wanted));
  const exact = matches.filter((d) => d.name.toLowerCase() === wanted);
  const hits = exact.length === 1 ? exact : matches;
  if (hits.length === 1) return hits[0];

  const names = devices.map((d) => `"${d.name}"`).join(", ") || "none";
  let why = "No speaker is chosen yet.";
  if (name) why = `${hits.length ? "More than one device matches" : "No device matches"} "${name}".`;
  throw new SpeakerError(`${why} Devices with volume control: ${names}. Set the right name as "speaker" in config.json or as SMARTTHINGS_SPEAKER, then restart the server.`);
}
