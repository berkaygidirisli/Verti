// Plans: goals with milestones and a progress bar. Hosted: stored in SQLite by the host. In a plain browser: localStorage.
import * as bridge from '../bridge.js';
import { addTodo } from './todo.js';
import { setFill } from '../fill.js';
import { t, pct as percent } from '../i18n.js';
import { defineTools, findOne } from '../tools.js';

const KEY = 'verti.plans';
const $ = (id) => document.getElementById(id);
const dialog = $('planDialog');
const titleInput = $('planTitle');
const form = $('milestoneForm');

let plans = [];
let current = null; // the plan open in the dialog
let isNew = false;  // not saved yet: it gets saved once it has a name

const progress = (p) => (p.milestones.length ? Math.round((p.milestones.filter((m) => m.done).length / p.milestones.length) * 100) : 0);
const nextText = (p) => {
  const next = p.milestones.find((m) => !m.done);
  return next ? t('Next: {0}', next.text) : t(p.milestones.length ? 'All milestones done' : 'No milestones yet');
};

function persist(p) {
  if (bridge.isHosted) bridge.send('savePlan', { id: p.id, title: p.title, milestones: p.milestones.map(({ id, text, done }) => ({ id, text, done })) });
  else localStorage.setItem(KEY, JSON.stringify(plans));
}

function remove(id) {
  plans = plans.filter((p) => p.id !== id);
  if (bridge.isHosted) bridge.send('deletePlan', { id });
  else localStorage.setItem(KEY, JSON.stringify(plans));
}

/** Saves the open plan if it has a name; a new one joins the list then. */
function saveCurrent() {
  if (!current.title) return false;
  if (isNew) { plans.push(current); isNew = false; }
  persist(current);
  renderCard();
  return true;
}

function renderCard() {
  const active = plans.filter((p) => progress(p) < 100).length;
  $('plansCount').textContent = plans.length ? t('{0} active', active) : '';
  $('plansEmpty').hidden = plans.length > 0;
  $('plansList').replaceChildren(...plans.map((p) => {
    const pct = progress(p);
    const li = document.createElement('li');
    const open = Object.assign(document.createElement('button'), { type: 'button', className: 'plan-open' });
    open.innerHTML =
      '<span class="meter-row"><span class="meter-label"></span><span class="meter-value"></span></span>' +
      '<span class="meter-track"><span class="meter-fill"></span></span>' +
      '<span class="plan-next"></span>';
    open.querySelector('.meter-label').textContent = p.title;
    open.querySelector('.meter-value').textContent = percent(pct);
    setFill(open.querySelector('.meter-fill'), pct);
    open.querySelector('.plan-next').textContent = nextText(p);
    open.setAttribute('aria-label', t('{0}, {1} done. {2}', p.title, percent(pct), nextText(p)));
    open.addEventListener('click', () => openPlan(p));
    li.append(open);
    return li;
  }));
}

function renderDialog(justDoneId) {
  $('planMilestones').replaceChildren(...current.milestones.map((m) => {
    const li = document.createElement('li');
    li.className = 'todo-item' + (m.done ? ' done' : '') + (m.id === justDoneId ? ' just-done' : '');

    const label = document.createElement('label');
    const box = Object.assign(document.createElement('input'), { type: 'checkbox', checked: m.done });
    box.addEventListener('change', () => {
      m.done = box.checked;
      saveCurrent();
      renderDialog(m.done ? m.id : null);
    });
    label.append(box, document.createTextNode(m.text));

    // Copies the milestone into the to-do list; the two aren't linked afterwards.
    const toTodo = Object.assign(document.createElement('button'), { type: 'button', className: 'btn small milestone-todo', textContent: t('+ To-do') });
    toTodo.setAttribute('aria-label', t('Add "{0}" to the to-do list', m.text));
    toTodo.addEventListener('click', () => {
      addTodo(m.text);
      Object.assign(toTodo, { textContent: t('Added'), disabled: true });
    });

    const removeBtn = Object.assign(document.createElement('button'), { type: 'button', className: 'todo-remove', textContent: '×' });
    removeBtn.setAttribute('aria-label', t('Delete milestone "{0}"', m.text));
    removeBtn.addEventListener('click', () => {
      current.milestones = current.milestones.filter((x) => x.id !== m.id);
      saveCurrent();
      renderDialog();
    });

    li.append(label, toTodo, removeBtn);
    return li;
  }));
}

function openPlan(p) {
  isNew = !p;
  current = p ?? { id: crypto.randomUUID(), title: '', milestones: [] };
  $('planDialogTitle').textContent = t(isNew ? 'New plan' : 'Plan');
  titleInput.value = current.title;
  form.reset();
  $('planError').textContent = '';
  const del = $('deletePlan');
  del.hidden = isNew;
  del.textContent = t('Delete plan');
  delete del.dataset.armed;
  renderDialog();
  dialog.showModal();
  (isNew ? titleInput : form.elements.text).focus();
}

/**
 * A new list arrived while the dialog is open (device sync, the assistant): the dialog goes on with the list's copy
 * of its plan. With its old copy, the next tick would save the old milestones over the ones just added elsewhere.
 */
function followOpenPlan() {
  const fresh = plans.find((p) => p.id === current.id);
  if (!fresh) { isNew = true; return; } // deleted elsewhere: an edit here saves it as a plan again
  const shown = JSON.stringify(current.milestones);
  current = fresh;
  if (document.activeElement !== titleInput) titleInput.value = current.title;
  if (JSON.stringify(current.milestones) !== shown) renderDialog();
}

titleInput.addEventListener('change', () => {
  const title = titleInput.value.trim();
  if (!title && !isNew) {
    titleInput.value = current.title; // a plan always keeps a name
    $('planError').textContent = t('A plan needs a name.');
    return;
  }
  $('planError').textContent = '';
  current.title = title;
  saveCurrent();
});

form.addEventListener('submit', (e) => {
  e.preventDefault();
  const text = form.elements.text.value.trim();
  if (!text) return;
  current.title = titleInput.value.trim() || current.title;
  if (!current.title) {
    $('planError').textContent = t('Give the plan a name first.');
    titleInput.focus();
    return;
  }
  $('planError').textContent = '';
  current.milestones.push({ id: crypto.randomUUID(), text, done: false });
  saveCurrent();
  renderDialog();
  form.reset();
  form.elements.text.focus();
});

// Two clicks to delete, so a stray click can't remove a plan.
$('deletePlan').addEventListener('click', (e) => {
  const del = e.currentTarget;
  if (!del.dataset.armed) {
    Object.assign(del, { textContent: t('Delete?') }).dataset.armed = '1';
    return;
  }
  remove(current.id);
  renderCard();
  dialog.close();
});

$('closePlan').addEventListener('click', () => dialog.close());
dialog.addEventListener('close', () => {
  // A name typed but not yet committed (no blur) still counts.
  const title = titleInput.value.trim();
  if (title && title !== current.title) { current.title = title; saveCurrent(); }
});

$('addPlan').addEventListener('click', () => openPlan(null));

export function initPlans() {
  if (!bridge.isHosted) {
    try { plans = JSON.parse(localStorage.getItem(KEY) ?? '[]'); } catch { plans = []; }
    if (!Array.isArray(plans)) plans = [];
    renderCard();
    return;
  }
  bridge.on('plans', ({ items }) => {
    plans = items;
    renderCard();
    if (dialog.open && current && !isNew) followOpenPlan();
  });
  bridge.send('getPlans');
}

// ---------- The assistant's actions (js/tools.js) ----------
// The same saves as the plan dialog (whole plan each time), so the host's checks (PlanStore.TryParse) are the same.

const shownPlan = (p) => ({ id: p.id, title: p.title, progress: progress(p), milestones: p.milestones.map(({ id, text, done }) => ({ id, text, done })) });
const findPlan = (plan) => findOne(plans, plan, 'plan', (p) => p.title);
const copyPlan = (p) => ({ ...p, milestones: p.milestones.map((m) => ({ ...m })) });
/** Puts a plan back as it was (or adds it back, as a new plan, if it was deleted). */
const putBack = (old, asNew = false) => () => {
  const p = asNew ? { ...copyPlan(old), id: crypto.randomUUID() } : copyPlan(old);
  plans = plans.some((x) => x.id === p.id) ? plans.map((x) => (x.id === p.id ? p : x)) : [...plans, p];
  persist(p);
  renderCard();
};

defineTools('plans', [
  {
    name: 'plans_list',
    description: 'List the plans (goals) with their milestones, progress and ids.',
    run: () => ({ result: { items: plans.map(shownPlan) } }),
  },
  {
    name: 'plans_add',
    description: 'Make a new plan, optionally with milestones in order.',
    params: {
      title: { type: 'string', required: true, maxLength: 200, description: 'The goal.' },
      milestones: { type: 'string', maxLength: 5000, description: 'Its milestones, one per line, in order.' },
    },
    run: ({ title, milestones = '' }) => {
      const steps = milestones.split('\n').map((m) => m.trim()).filter(Boolean);
      if (steps.length > 100) return { error: 'At most 100 milestones.' };
      if (steps.some((m) => m.length > 500)) return { error: 'A milestone is too long (500 characters at most).' };
      const p = { id: crypto.randomUUID(), title, milestones: steps.map((text) => ({ id: crypto.randomUUID(), text, done: false })) };
      plans.push(p);
      persist(p);
      renderCard();
      return { result: shownPlan(p), done: t('Made plan "{0}"', p.title), undo: () => { remove(p.id); renderCard(); } };
    },
  },
  {
    name: 'plans_add_milestone',
    description: 'Add a milestone at the end of a plan.',
    params: {
      plan: { type: 'string', required: true, description: 'The plan\'s id, or words from its title.' },
      text: { type: 'string', required: true, maxLength: 500, description: 'The milestone.' },
    },
    run: ({ plan, text }) => {
      const { item: p, ...miss } = findPlan(plan);
      if (!p) return miss;
      if (p.milestones.length >= 100) return { error: 'This plan has 100 milestones already.' };
      const old = copyPlan(p);
      p.milestones.push({ id: crypto.randomUUID(), text, done: false });
      persist(p);
      renderCard();
      return { result: shownPlan(p), done: t('Added "{0}" to {1}', text, p.title), undo: putBack(old) };
    },
  },
  {
    name: 'plans_check_milestone',
    description: 'Mark a plan\'s milestone done (or not done with done false).',
    params: {
      plan: { type: 'string', required: true, description: 'The plan\'s id, or words from its title.' },
      milestone: { type: 'string', required: true, description: 'The milestone\'s id, or words from it.' },
      done: { type: 'boolean', description: 'false to mark it not done. Default true.' },
    },
    run: ({ plan, milestone, done = true }) => {
      const { item: p, ...miss } = findPlan(plan);
      if (!p) return miss;
      const { item: m, ...none } = findOne(p.milestones, milestone, 'milestone');
      if (!m) return none;
      const old = copyPlan(p);
      m.done = done;
      persist(p);
      renderCard();
      return { result: shownPlan(p), done: t(done ? 'Done: "{0}" ({1})' : 'Not done: "{0}" ({1})', m.text, p.title), undo: putBack(old) };
    },
  },
  {
    name: 'plans_remove',
    description: 'Delete a whole plan, or only one of its milestones.',
    params: {
      plan: { type: 'string', required: true, description: 'The plan\'s id, or words from its title.' },
      milestone: { type: 'string', description: 'Only this milestone (its id or words from it).' },
    },
    run: ({ plan, milestone }) => {
      const { item: p, ...miss } = findPlan(plan);
      if (!p) return miss;
      const old = copyPlan(p);
      if (milestone) {
        const { item: m, ...none } = findOne(p.milestones, milestone, 'milestone');
        if (!m) return none;
        p.milestones = p.milestones.filter((x) => x !== m);
        persist(p);
        renderCard();
        return { result: shownPlan(p), done: t('Deleted milestone "{0}"', m.text), undo: putBack(old) };
      }
      remove(p.id);
      renderCard();
      return { result: { removed: p.title }, done: t('Deleted plan "{0}"', p.title), undo: putBack(old, true) };
    },
  },
]);
