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
