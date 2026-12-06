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
      if (op === "$gt") return values.some((v) => v != null && v > arg);
      if (op === "$in") return values.some((v) => arg.some((a) => same(v, a)));
      throw new Error(`fakeDb: unsupported operator ${op}`);
    });
  }
  return values.some((v) => same(v, cond));
};

const matches = (doc, filter) =>
  Object.entries(filter || {}).every(([key, cond]) => (key === "$or" ? cond.some((f) => matches(doc, f)) : opMatch(valuesAt(doc, key), cond)));

class Query {
  constructor(run) { this.run = run; this.opts = { password: false, lean: false }; }
  lean() { return this; }
  maxTimeMS() { return this; }
  sort(spec) { this.opts.sort = spec; return this; }
  limit() { return this; }
  select(s) { if (typeof s === "string" && s.includes("+password")) this.opts.password = true; return this; }
  then(res, rej) { return Promise.resolve().then(() => this.run(this.opts)).then(res, rej); }
  catch(rej) { return this.then(undefined, rej); }
}

class FakeModel {
  constructor(name, { hidden = [], unique = [], failWith = null } = {}) {
    Object.assign(this, { name, docs: [], hidden: new Set(hidden), unique, failWith, calls: [] });
  }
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
    const doc = { _id: new ObjectId(), verified: false, admin: false, courses: [], failedLoginCount: 0, lockUntil: null, sessionLimitExempt: false, ...clone(data) };
    this.docs.push(doc);
    return this._out(doc, { password: true });
  }
  _sorted(list, spec) {
    if (!spec) return list;
    const [[key, dir]] = Object.entries(spec);
    return [...list].sort((a, b) => (String(a[key]) < String(b[key]) ? -dir : String(a[key]) > String(b[key]) ? dir : 0));
  }
  find(filter) { this._guard("find"); return new Query((o) => this._sorted(this._find(filter), o.sort).map((d) => this._out(d, o))); }
  findOne(filter) { this._guard("findOne"); return new Query((o) => this._out(this._sorted(this._find(filter), o.sort)[0], o)); }
  findById(id) { return this.findOne({ _id: id }); }
  async exists(filter) { return this._find(filter)[0] ? { _id: this._find(filter)[0]._id } : null; }

  _apply(doc, update) {
    // Mongoose wraps a plain-object update in $set
    if (!Object.keys(update).some((k) => k.startsWith("$"))) update = { $set: update };
    for (const [k, v] of Object.entries(update.$set || {})) if (!k.includes("$")) doc[k] = clone(v);
    for (const [k, v] of Object.entries(update.$inc || {})) doc[k] = (doc[k] || 0) + v;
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
      doc = { _id: new ObjectId(), ...Object.fromEntries(Object.entries(filter).filter(([k]) => !k.includes(".") && !k.startsWith("$"))) };
      this.docs.push(doc); upserted = 1;
    }
    if (!doc) return { matchedCount: 0, modifiedCount: 0 };
    if (Array.isArray(update)) throw new Error("fakeDb: pipeline updates unsupported");
    const before = JSON.stringify(doc);
    this._apply(doc, update);
    return { matchedCount: 1, modifiedCount: JSON.stringify(doc) !== before || upserted ? 1 : 0, upsertedCount: upserted };
  }
  async updateMany(filter, update) { this._guard("updateMany"); const m = this._find(filter); m.forEach((d) => this._apply(d, update)); return { modifiedCount: m.length }; }
  findOneAndUpdate(filter, update, opts = {}) {
    this._guard("findOneAndUpdate");
    return new Query((o) => {
      let d = this._find(filter)[0];
      let created = false;
      if (!d && opts.upsert) {
        d = { _id: new ObjectId(), ...Object.fromEntries(Object.entries(filter).filter(([k]) => !k.includes(".") && !k.startsWith("$"))) };
        for (const field of this.unique) if (update.$set && update.$set[field] !== undefined && this.docs.some((x) => same(x[field], update.$set[field]))) throw Object.assign(new Error("E11000"), { code: 11000 });
        this.docs.push(d); created = true;
      }
      if (!d) return null;
      const before = clone(d); this._apply(d, update);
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
