/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 *
 * Snapshot undo history for editors whose state serializes to a string.
 * Call reset() after loading, commit() after every change; undo()/redo()
 * hand the stored state to `restore`.
 */
export class History {
  constructor(capture, restore, limit = 200) {
    this.capture = capture;
    this.restore = restore;
    this.limit = limit;
    this.undoStack = [];
    this.redoStack = [];
    this.current = null;
  }

  reset() {
    this.current = this.capture();
    this.undoStack = [];
    this.redoStack = [];
  }

  /** Record the state after a change. Returns false if nothing changed. */
  commit() {
    const state = this.capture();
    if (state === this.current) return false;
    if (this.current != null) this.undoStack.push(this.current);
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.current = state;
    this.redoStack = [];
    return true;
  }

  get canUndo() { return this.undoStack.length > 0; }
  get canRedo() { return this.redoStack.length > 0; }

  undo() {
    if (!this.canUndo) return false;
    this.redoStack.push(this.current);
    this.current = this.undoStack.pop();
    this.restore(this.current);
    return true;
  }

  redo() {
    if (!this.canRedo) return false;
    this.undoStack.push(this.current);
    this.current = this.redoStack.pop();
    this.restore(this.current);
    return true;
  }
}

/** True when keyboard focus is in a text field inside `root` (native undo applies). */
export function editingText(root) {
  const a = document.activeElement;
  return !!a && root.contains(a) && (a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && /^(text|search|url|email|number|date|)$/.test(a.type)) || a.isContentEditable);
}

/**
 * Undo for edits to a shared RDF graph. Each operation records exactly the
 * statements it added and removed, so undoing it does not disturb changes
 * made elsewhere in the project (scripts, schedules…) in the meantime.
 */
export class GraphHistory {
  constructor(graph, limit = 200) {
    this.g = graph;
    this.limit = limit;
    this.undoStack = [];
    this.redoStack = [];
  }

  static key(s, p, o) { return `${s}\u0001${p}\u0001${o.t}\u0001${o.v}`; }

  triples() {
    const out = new Set();
    for (const [s, props] of this.g.subjects) {
      for (const [p, arr] of props) for (const o of arr) out.add(GraphHistory.key(s, p, o));
    }
    return out;
  }

  /** Run `fn`, recording its effect on the graph as one undo step. */
  record(fn) {
    const before = this.triples();
    let result;
    try { result = fn(); } finally {
      const after = this.triples();
      const added = [...after].filter((k) => !before.has(k));
      const removed = [...before].filter((k) => !after.has(k));
      if (added.length || removed.length) {
        this.undoStack.push({ added, removed });
        if (this.undoStack.length > this.limit) this.undoStack.shift();
        this.redoStack = [];
      }
    }
    return result;
  }

  apply(add, remove) {
    for (const k of remove) {
      const [s, p, t, v] = k.split('\u0001');
      this.g.remove(s, p, { t, v });
      if (this.g.subjects.get(s)?.size === 0) this.g.removeSubject(s);
    }
    for (const k of add) {
      const [s, p, t, v] = k.split('\u0001');
      this.g.add(s, p, { t, v });
    }
  }

  get canUndo() { return this.undoStack.length > 0; }
  get canRedo() { return this.redoStack.length > 0; }

  undo() {
    const op = this.undoStack.pop();
    if (!op) return false;
    this.apply(op.removed, op.added);
    this.redoStack.push(op);
    return true;
  }

  redo() {
    const op = this.redoStack.pop();
    if (!op) return false;
    this.apply(op.added, op.removed);
    this.undoStack.push(op);
    return true;
  }
}
