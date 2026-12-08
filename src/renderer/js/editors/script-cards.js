/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 *
 * Index-card view of a script: one card per scene, with a synopsis and
 * colour stored on the scene record in project.rdf (dc:description,
 * cx:colour). Dragging a card moves the scene within the script.
 */
import { NS, lit } from '../rdf.js';
import { paragraphText } from './script-editor.js';

export const CARD_COLOURS = ['none', 'white', 'blue', 'pink', 'yellow', 'green', 'gold', 'salmon', 'cherry'];

export class ScriptCards {
  constructor(editor) {
    this.editor = editor;
    this.el = document.createElement('div');
    this.el.className = 'cards-view';
  }

  render() {
    const ed = this.editor;
    const g = ed.project.g;
    ed.syncScenes();
    const heads = [...ed.page.querySelectorAll(':scope > p.sceneheading')];
    if (!heads.length) {
      this.el.innerHTML = '<p class="cards-empty">This script has no scene headings yet.</p>';
      return;
    }
    this.el.replaceChildren(...heads.map((h, i) => {
      const r = ed.sceneRecord(h);
      const card = document.createElement('article');
      card.className = 'scene-card';
      card.draggable = true;
      card.dataset.index = i;
      const colour = (r && g.str(r, NS.CX + 'colour')) || 'none';
      card.dataset.colour = colour;
      if (h.getAttribute('omit') === 'true') card.classList.add('omitted');

      const head = document.createElement('header');
      const num = document.createElement('span');
      num.className = 'num';
      num.textContent = h.getAttribute('scenestr') || String(i + 1);
      const title = document.createElement('span');
      title.className = 'title';
      title.textContent = paragraphText(h).toUpperCase() || '(untitled scene)';
      head.append(num, title);

      const syn = document.createElement('textarea');
      syn.className = 'synopsis';
      syn.placeholder = firstAction(ed, h) || 'Synopsis';
      syn.value = r ? g.str(r, NS.DC + 'description') : '';
      syn.addEventListener('change', () => {
        if (!r) return;
        if (syn.value) g.set(r, NS.DC + 'description', lit(syn.value));
        else g.remove(r, NS.DC + 'description');
        ed.project.touch('props');
      });

      const foot = document.createElement('footer');
      const sel = document.createElement('select');
      sel.title = 'Card colour';
      for (const c of CARD_COLOURS) {
        const o = document.createElement('option');
        o.value = c; o.textContent = c === 'none' ? 'No colour' : c[0].toUpperCase() + c.slice(1);
        sel.append(o);
      }
      sel.value = CARD_COLOURS.includes(colour) ? colour : 'none';
      sel.addEventListener('change', () => {
        if (!r) return;
        if (sel.value === 'none') g.remove(r, NS.CX + 'colour'); else g.set(r, NS.CX + 'colour', lit(sel.value));
        card.dataset.colour = sel.value;
        ed.project.touch('props');
      });
      const go = document.createElement('button');
      go.textContent = 'Go to scene';
      go.addEventListener('click', () => ed.app.showScriptView(ed, h));
      foot.append(sel, go);

      card.append(head, syn, foot);
      this.bindDrag(card);
      return card;
    }));
  }

  bindDrag(card) {
    card.addEventListener('dragstart', (e) => {
      if (e.target.closest('textarea,select,button')) { e.preventDefault(); return; }
      e.dataTransfer.setData('text/x-cymrx-scene', card.dataset.index);
      e.dataTransfer.effectAllowed = 'move';
      card.classList.add('dragging');
    });
    card.addEventListener('dragend', () => card.classList.remove('dragging'));
    card.addEventListener('dragover', (e) => {
      if (!e.dataTransfer.types.includes('text/x-cymrx-scene')) return;
      e.preventDefault();
      card.classList.add('drop-target');
    });
    card.addEventListener('dragleave', () => card.classList.remove('drop-target'));
    card.addEventListener('drop', (e) => {
      e.preventDefault();
      card.classList.remove('drop-target');
      const from = Number(e.dataTransfer.getData('text/x-cymrx-scene'));
      const to = Number(card.dataset.index);
      if (Number.isNaN(from) || from === to) return;
      this.editor.moveScene(from, to);
      this.render();
    });
  }
}

function firstAction(ed, h) {
  for (let n = h.nextElementSibling; n && n.className !== 'sceneheading'; n = n.nextElementSibling) {
    if (n.className === 'action' && n.textContent.trim()) return n.textContent.trim().slice(0, 140);
  }
  return '';
}
