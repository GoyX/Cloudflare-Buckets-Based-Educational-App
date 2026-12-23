/**
 * Minimal in-memory stand-in for the Mongoose models, implementing only the operations
 * this app performs. It lets tests drive the REAL Express app over HTTP without MongoDB.
 */
const mongoose = require("mongoose");
const { ObjectId } = mongoose.Types;

const clone = (v) => (v instanceof ObjectId || v instanceof Date ? v : Array.isArray(v) ? v.map(clone) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clone(x)])) : v);
const same = (a, b) => (a instanceof ObjectId || b instanceof ObjectId ? String(a) === String(b) : a instanceof Date && b instanceof Date ? +a === +b : a === b);

// All values reachable at a dotted path, flattening arrays ("sessions.sessionId", "chapters.videos.videoId").
const valuesAt = (doc, path) => {
  let cur = [doc];
  for (const key of path.split(".")) {
    cur = cur.flatMap((c) => (c == null ? [] : Array.isArray(c) ? c.map((x) => x && x[key]) : [c[key]])).flatMap((v) => v);
  }
  return cur;
};

const opMatch = (values, cond) => {
  if (cond && typeof cond === "object" && !(cond instanceof ObjectId) && !(cond instanceof Date) && !Array.isArray(cond)) {
    return Object.entries(cond).every(([op, arg]) => {
      if (op === "$ne") return !values.some((v) => same(v, arg));
      if (op === "$lt") return values.some((v) => v != null && v < arg);
      if (op === "$gte") return values.some((v) => v != null && v >= arg);
      if (op === "$lte") return values.some((v) => v != null && v <= arg);
      if (op === "$exists") return values.some((v) => v !== undefined) === arg;
      if (op === "$gt") return values.some((v) => v != null && v > arg);
      if (op === "$in") return values.some((v) => arg.some((a) => same(v, a)));
      throw new Error(`fakeDb: unsupported operator ${op}`);
    });
  }
  // MongoDB: { field: null } also matches a missing field
  return values.some((v) => (cond === null ? v === null || v === undefined : same(v, cond)));
};

// Resolves "chapters.$.videos" / "chapters.$[c].videos.$[v].x" to the objects to change.
const targetsOf = (doc, key, filter, arrayFilters = []) => {
  const parts = key.split(".");
  let holders = [doc];
  let prefix = [];
  for (let i = 0; i < parts.length - 1; i++) {
    const part = parts[i];
    if (part === "$" || part.startsWith("$[")) {
      const base = prefix.join(".") + ".";
      const conditions =
        part === "$"
          ? Object.entries(filter).filter(([k]) => k.startsWith(base)).map(([k, v]) => [k.slice(base.length), v])
          : arrayFilters
              .flatMap((f) => Object.entries(f))
              .filter(([k]) => k.startsWith(part.slice(2, -1) + "."))
              .map(([k, v]) => [k.slice(part.length - 2), v]);
      const picked = holders.flatMap((list) => (list || []).filter((el) => matches(el, Object.fromEntries(conditions))));
      holders = part === "$" ? picked.slice(0, 1) : picked;
    } else {
      holders = holders.map((h) => h[part]).filter(Boolean);
      prefix.push(part);
    }
  }
  return { holders, field: parts[parts.length - 1] };
};

const matches = (doc, filter) =>
  Object.entries(filter || {}).every(([key, cond]) => (key === "$or" ? cond.some((f) => matches(doc, f)) : opMatch(valuesAt(doc, key), cond)));

class Query {
  constructor(run) { this.run = run; this.opts = { password: false, lean: false }; }
  lean() { return this; }
  maxTimeMS() { return this; }
  sort(spec) { this.opts.sort = spec; return this; }
  limit(n) { this.opts.limit = n; return this; }
  select(s) { if (typeof s === "string" && s.includes("+password")) this.opts.password = true; return this; }
  then(res, rej) { return Promise.resolve().then(() => this.run(this.opts)).then(res, rej); }
  catch(rej) { return this.then(undefined, rej); }
}

class FakeModel {
  constructor(name, { hidden = [], unique = [], uniqueTogether = [], timestamps = false, failWith = null } = {}) {
    Object.assign(this, { name, docs: [], hidden: new Set(hidden), unique, uniqueTogether, timestamps, failWith, calls: [] });
  }
  async createIndexes() { return this; }
  _guard(op) { this.calls.push(op); if (this.failWith) throw this.failWith; }
  _out(doc, opts) {
    if (!doc) return null;
    const out = clone(doc);
    for (const h of this.hidden) if (!(opts && opts[h])) delete out[h];
    if (opts && opts.password === false && this.hidden.has("password")) delete out.password;
    return out;
  }
  _find(filter) { return this.docs.filter((d) => matches(d, filter)); }

  async create(data) {
    this._guard("create");
    for (const field of this.unique) {
      if (data[field] !== undefined && this.docs.some((d) => same(d[field], data[field]))) {
        throw Object.assign(new Error(`E11000 duplicate key ${field}`), { code: 11000, keyPattern: { [field]: 1 } });
      }
    }
    // Compound unique index that only applies when every listed field exists (partial index).
    for (const fields of this.uniqueTogether) {
      if (fields.every((f) => data[f] !== undefined) && this.docs.some((d) => fields.every((f) => d[f] !== undefined && same(String(d[f]), String(data[f]))))) {
        throw Object.assign(new Error(`E11000 duplicate key ${fields}`), { code: 11000, keyPattern: Object.fromEntries(fields.map((f) => [f, 1])) });
      }
    }
    const doc = { _id: new ObjectId(), verified: false, admin: false, courses: [], failedLoginCount: 0, lockUntil: null, sessionLimitExempt: false, ...clone(data) };
    if (this.timestamps) { doc.createdAt = new Date(); doc.updatedAt = new Date(); }
    this.docs.push(doc);
    return this._out(doc, { password: true });
  }
  _sorted(list, spec) {
    if (!spec) return list;
    const value = (v) => (typeof v === "number" || v instanceof Date ? +v : String(v));
    return [...list].sort((a, b) => {
      for (const [key, dir] of Object.entries(spec)) {
        const x = value(a[key]), y = value(b[key]);
        if (x !== y) return x < y ? -dir : dir;
      }
      return 0;
    });
  }
  find(filter) { this._guard("find"); return new Query((o) => this._sorted(this._find(filter), o.sort).slice(0, o.limit ?? Infinity).map((d) => this._out(d, o))); }
  findOne(filter) { this._guard("findOne"); return new Query((o) => this._out(this._sorted(this._find(filter), o.sort)[0], o)); }
  findById(id) { return this.findOne({ _id: id }); }
  async exists(filter) { return this._find(filter)[0] ? { _id: this._find(filter)[0]._id } : null; }

  _apply(doc, update, filter = {}, arrayFilters = []) {
    // Mongoose wraps a plain-object update in $set
    if (!Object.keys(update).some((k) => k.startsWith("$"))) update = { $set: update };
    if (this.timestamps) doc.updatedAt = new Date();
    for (const [k, v] of Object.entries(update.$set || {})) {
      if (!k.includes("$")) doc[k] = clone(v);
      else { const t = targetsOf(doc, k, filter, arrayFilters); t.holders.forEach((h) => { h[t.field] = clone(v); }); }
    }
    for (const k of Object.keys(update.$unset || {})) delete doc[k];
    // positional $pull / $push ("chapters.$.videos")
    for (const op of ["$pull", "$push"]) {
      for (const [k, v] of Object.entries(update[op] || {})) {
        if (!k.includes("$")) continue;
        const t = targetsOf(doc, k, filter, arrayFilters);
        t.holders.forEach((h) => {
          if (op === "$push") (h[t.field] ||= []).push(clone(v));
          else h[t.field] = (h[t.field] || []).filter((x) => !Object.entries(v).every(([kk, vv]) => same(x[kk], vv)));
        });
        delete update[op][k];
      }
    }
    for (const [k, v] of Object.entries(update.$inc || {})) {
      // "b.7" increments a key inside a sub-document, creating it as MongoDB does.
      const parts = k.split(".");
      const holder = parts.slice(0, -1).reduce((h, part) => (h[part] ||= {}), doc);
      holder[parts.at(-1)] = (holder[parts.at(-1)] || 0) + v;
    }
    for (const [k, v] of Object.entries(update.$addToSet || {})) { doc[k] = doc[k] || []; if (!doc[k].some((x) => same(x, v))) doc[k].push(v); }
    for (const [k, v] of Object.entries(update.$pull || {})) doc[k] = (doc[k] || []).filter((x) => (v && typeof v === "object" && !(v instanceof ObjectId) ? !Object.entries(v).every(([kk, vv]) => same(x[kk], vv)) : !same(x, v)));
    for (const [k, v] of Object.entries(update.$push || {})) {
      doc[k] = doc[k] || [];
      if (v && v.$each) { doc[k].push(...clone(v.$each)); if (v.$slice) doc[k] = doc[k].slice(v.$slice); } else doc[k].push(clone(v));
    }
    return doc;
  }
  async updateOne(filter, update, opts = {}) {
    this._guard("updateOne");
    let doc = this._find(filter)[0];
    let upserted = 0;
    if (!doc && opts.upsert) {
      doc = { _id: new ObjectId(), ...Object.fromEntries(Object.entries(filter).filter(([k]) => !k.includes(".") && !k.startsWith("$"))), ...clone(update.$setOnInsert || {}) };
      this.docs.push(doc); upserted = 1;
    }
    if (!doc) return { matchedCount: 0, modifiedCount: 0 };
    if (Array.isArray(update)) throw new Error("fakeDb: pipeline updates unsupported");
    const before = JSON.stringify(doc);
    this._apply(doc, clone(update), filter, opts.arrayFilters);
    return { matchedCount: 1, modifiedCount: JSON.stringify(doc) !== before || upserted ? 1 : 0, upsertedCount: upserted };
  }
  async updateMany(filter, update) { this._guard("updateMany"); const m = this._find(filter); m.forEach((d) => this._apply(d, clone(update), filter)); return { modifiedCount: m.length }; }
  findOneAndUpdate(filter, update, opts = {}) {
    this._guard("findOneAndUpdate");
    return new Query((o) => {
      let d = this._find(filter)[0];
      let created = false;
      if (!d && opts.upsert) {
        d = { _id: new ObjectId(), ...Object.fromEntries(Object.entries(filter).filter(([k]) => !k.includes(".") && !k.startsWith("$"))) };
        for (const field of this.unique) if (update.$set && update.$set[field] !== undefined && this.docs.some((x) => same(x[field], update.$set[field]))) throw Object.assign(new Error("E11000"), { code: 11000 });
        Object.assign(d, clone(update.$setOnInsert || {}));
        this.docs.push(d); created = true;
      }
      if (!d) return null;
      const before = clone(d); this._apply(d, clone(update), filter, opts.arrayFilters);
      return this._out(opts.new || created ? d : before, o);
    });
  }
  findOneAndDelete(filter) {
    this._guard("findOneAndDelete");
    return new Query((o) => { const d = this._find(filter)[0]; if (!d) return null; this.docs.splice(this.docs.indexOf(d), 1); return this._out(d, o); });
  }
  findByIdAndDelete(id) { return this.findOneAndDelete({ _id: id }); }
  findByIdAndUpdate(id, update, opts) { return this.findOneAndUpdate({ _id: id }, update, opts); }
  async countDocuments(filter) { this._guard("countDocuments"); return this._find(filter).length; }
  async insertMany(list) { return Promise.all(list.map((d) => this.create(d))); }
  async deleteOne(filter) { const d = this._find(filter)[0]; if (d) this.docs.splice(this.docs.indexOf(d), 1); return { deletedCount: d ? 1 : 0 }; }
  async deleteMany(filter) { const m = this._find(filter); this.docs = this.docs.filter((d) => !m.includes(d)); return { deletedCount: m.length }; }
  reset() { this.docs = []; this.calls = []; this.failWith = null; }
}

module.exports = { FakeModel, ObjectId };
