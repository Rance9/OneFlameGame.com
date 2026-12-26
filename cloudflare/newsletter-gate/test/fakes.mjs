// Stand-ins for the parts of Cloudflare the gate uses, so it can run with Node on this computer.
import { Limits } from '../src/index.js';

/** A Durable Object storage kept in a Map, with the calls the Limits object uses. */
export class FakeStorage {
  constructor() {
    this.map = new Map();
    this.alarm = null;
  }
  async get(keys) {
    return new Map(keys.filter((k) => this.map.has(k)).map((k) => [k, this.map.get(k)]));
  }
  async put(entries) {
    for (const [k, v] of Object.entries(entries)) this.map.set(k, v);
  }
  async delete(keys) {
    for (const k of keys) this.map.delete(k);
  }
  async list() {
    return new Map(this.map);
  }
  async getAlarm() {
    return this.alarm;
  }
  async setAlarm(t) {
    this.alarm = t;
  }
}

/** A Durable Object namespace with one Limits object in it. */
export function fakeLimits() {
  const storage = new FakeStorage();
  const object = new Limits({ storage });
  return {
    storage,
    object,
    idFromName: (name) => name,
    get: () => ({ fetch: (url, init) => object.fetch(new Request(url, init)) }),
  };
}
